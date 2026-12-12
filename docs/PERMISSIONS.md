# Dm HR — Permissions and Access Control

| | |
|---|---|
| Version | 1.0 (approved 2026-12-08) |
| Date | 2026-12-08 |
| Related | [PRD.md](PRD.md) §2 and §13, [MODULES.md](MODULES.md) D, [ARCHITECTURE.md](ARCHITECTURE.md) §8, [DATABASE.md](DATABASE.md) §3.5 |

---

## 1. Model

```
User ──< TenantMembership ──< MembershipRole(scope) >── Role ──< RolePermission >── Permission
```

- A **permission** is a code in the form `module.resource.action`. The catalogue lives in `packages/permissions` (a single source of truth), is seeded into the `permission` table, and is checked by tests.
- A **role** is a set of permissions owned by a tenant. Default roles are created from templates when a tenant is onboarded, and tenants can edit them or create their own.
- A **role assignment** (`membership_role`) has a **scope**: `tenant`, `company`, `branch` or `department`.
- **Implicit scopes** need no assignment row:
  - **self:** the member's own employee record, for `self.*` permissions;
  - **reporting line:** employees who report to the member, for `team.*` permissions.
- **Effective access** is the union of all the member's assignments in the active tenant. Each assignment applies only within its own scope.
- **Plan features gate permissions.** Every permission belongs to a module feature. If the tenant's plan doesn't include the feature, the permission is ignored, even if a role holds it.

---

## 2. Authorization algorithm (in the DAL)

```
can(ctx, permission, target?):
  1. feature(permission.module) not enabled for the tenant         → deny
  2. collect the assignments whose role holds the permission
     (directly or through `implies`)
  3. no target (e.g. "create in some scope") → allow if any assignment exists,
     then check the chosen company/branch/department against those scopes
  4. target given → resolve the target's org position:
       employee-linked records → the employee's employment record
       (current, or the last one if exited)
     allow if any assignment's scope contains it:
       tenant     → always
       company    → target.company_id = scope.company_id
       branch     → target.branch_id  = scope.branch_id
       department → target.department_id is scope.department_id or a descendant
       self       → target.employee_id = ctx.employeeId
       reporting  → target.employee_id is in ctx's reporting line
  5. otherwise deny
```

- **Lists** turn the same rules into a SQL `WHERE` clause: the OR of the scope filters of every assignment that grants the permission. Results are never fetched first and filtered afterwards.
- **Denied by scope looks like not found.** A target outside the user's scope returns *not found* rather than *forbidden*, so the user can't learn that the record exists.
- **Reporting line depth** is a company setting: direct reports only, or all levels (MODULES N). It is computed with a recursive CTE over the current `employment_record.manager_employee_id`.
- **Request cache:** permissions and scopes are loaded once per request inside `getTenantContext()`, never cached across requests, so role changes take effect on the next request (MODULES D, AC3).

---

## 3. Sensitive permission groups

These permissions are **never** given out implicitly by `.manage` permissions outside the group. They are off in custom roles until ticked, are shown with a warning in the role editor, and **every read** they allow is audited.

| Group | Permissions | Protects |
|---|---|---|
| Salary | `employee.salary.view`, `employee.salary.manage` | Salary assignments and components |
| Bank | `employee.bank.view`, `employee.bank.manage` | IBANs |
| Identity | `employee.identity.view`, `employee.identity.manage`, `document.identity.view` | National ID, Iqama and passport numbers and documents |
| Confidential documents | `document.confidential.view` | Categories marked confidential |
| Payroll | `payroll.*`, `report.payroll.view` | Runs, payslips, inputs, social-insurance figures |
| Loans and settlements | `loan.view`, `loan.manage`, `settlement.*` | Loan balances and exit settlements |
| Audit | `audit.view` | The audit log (contains before and after values) |

**Field-level enforcement:** DTO builders include sensitive fields only when the caller holds the group's permission **for that target**. Without it, the field isn't in the response at all. It isn't sent masked or hidden with CSS (MODULES E, AC1).

---

## 4. Permission catalogue (v1)

`implies` links are shown as →. Every `.manage` implies the matching `.view`.

### 4.1 Tenant administration
| Permission | Meaning |
|---|---|
| `tenant.settings.manage` | Tenant-wide settings, slug, default language |
| `tenant.billing.manage` | Subscription, invoices, payment methods (account owners by default) |
| `tenant.data.export` | Full tenant data export |
| `company.profile.manage` | Companies (legal entities) |
| `company.settings.manage` | Company setting versions (payroll, attendance, leave, general) |
| `branch.manage` | Branches, geofences |
| `kiosk.manage` | QR stations and kiosk devices |
| `org.structure.manage` | Departments, teams, positions, designations, grades, employee categories |
| `org.calendar.manage` | Work calendars and holidays |
| `company.view` / `branch.view` / `org.structure.view` / `org.calendar.view` | Read-only organization pages: companies, branches, departments and the job catalogue, calendars (D48). Each matching `.manage` implies its view |
| `org.chart.view` | The organizational chart |
| `user.view` / `user.invite` / `user.manage` | Memberships, invitations, activation, session revocation |
| `role.manage` / `role.assign` | Roles, and assigning roles to members |
| `audit.login.view` | Tenant access history |
| `audit.view` | The audit log (sensitive) |
| `workflow.definition.manage` | Approval workflow definitions |
| `workflow.admin` | Reassign tasks, view every instance, cancel stuck workflows |
| `announcement.manage` | Announcements |
| `hr_request.type.manage` / `hr_request.view` / `hr_request.fulfil` | HR request types and handling |

### 4.2 Employees and documents
| Permission | Meaning |
|---|---|
| `employee.view` | Employee profiles (non-sensitive fields) |
| `employee.create` / `employee.update` | Create and edit non-sensitive data |
| `employee.lifecycle.manage` | Start lifecycle events (promotion, transfer, termination, rehire…) |
| `employee.import` | Excel import |
| `employee.salary.view` / `.manage` | Sensitive: salary |
| `employee.bank.view` / `.manage` | Sensitive: bank |
| `employee.identity.view` / `.manage` | Sensitive: identity |
| `document.view` / `document.upload` / `document.delete` | Documents in normal categories |
| `document.identity.view` / `document.confidential.view` | Sensitive categories |
| `document.category.manage` | Document categories and reminder offsets |

### 4.3 Time: shifts, attendance, leave
| Permission | Meaning |
|---|---|
| `shift.manage` / `schedule.assign` / `schedule.view` | Shifts, rotations, schedule assignment |
| `attendance.view` | The attendance board and records |
| `attendance.manual.create` | Manual attendance entries |
| `attendance.recalculate` | Re-run attendance evaluation for a range |
| `overtime.view` / `overtime.manage` | Overtime records, compensation choice |
| `leave.view` / `leave.calendar.view` | Leave records and calendars |
| `leave.request.onbehalf` | Submit leave for another employee |
| `leave.type.manage` / `leave.policy.manage` | Leave configuration |
| `leave.balance.adjust` | Manual ledger adjustments, opening balances |

### 4.4 Money
| Permission | Meaning |
|---|---|
| `payroll.view` | Runs and payslips within scope |
| `payroll.setup.manage` | Components, structures, social-insurance schemes, periods |
| `payroll.input.manage` | Variable inputs and imports |
| `payroll.run.process` | Create, calculate and recalculate runs, and submit them for approval |
| `payroll.run.lock` | Lock approved runs, mark them paid, start reversals |
| `payroll.adjustment.manage` | Payroll adjustments |
| `payroll.export.payment` | The net-pay register with IBANs (also needs `employee.bank.view`) |
| `loan.view` / `loan.manage` / `loan.type.manage` | Loans and advances |
| `settlement.view` / `settlement.calculate` / `settlement.override` | Final settlements (overriding a line requires a reason) |
| `eos.ruleset.manage` | End-of-service rule sets |

### 4.5 Reports
`report.employee.view`, `report.attendance.view`, `report.leave.view`, `report.payroll.view` (sensitive), `report.loan.view` (sensitive), `report.turnover.view`, `report.analytics.view`, `report.export`. Report rows are always limited by the scope of the matching domain permission.

### 4.6 Implicit-scope permissions
| Scope | Permissions |
|---|---|
| **self** | `self.profile.view`, `self.profile.request_change`, `self.attendance.punch`, `self.attendance.view`, `self.attendance.correction`, `self.leave.view`, `self.leave.request`, `self.payslip.view`, `self.document.view`, `self.document.upload_requested`, `self.loan.view`, `self.loan.request`, `self.hr_request.submit`, `self.delegation.manage` |
| **reporting line** | `team.dashboard.view`, `team.employee.view` (limited profile), `team.attendance.view`, `team.leave.view`, `team.schedule.view`, `team.report.view` |

### 4.7 Platform permissions (platform staff only; never held by tenant roles)
`platform.tenant.view`, `platform.tenant.manage`, `platform.tenant.suspend`, `platform.plan.manage`, `platform.billing.view`, `platform.billing.manage`, `platform.settings.manage`, `platform.audit.view`, `platform.support.request`.
| Platform role | Holds |
|---|---|
| Super admin | Everything |
| Support | `platform.tenant.view`, `platform.support.request` |
| Billing | `platform.tenant.view`, `platform.billing.*`, `platform.plan.manage` |

**As built in Phase 6 (approved 2026-12-08).** The roles live in `PLATFORM_ROLE_PERMISSIONS` in `@dmhr/permissions`; staff rows are in `platform_admin`.
- **Getting in.** `/platform` needs an active `platform_admin` row **and** two-step sign-in. Anyone else gets a plain 404, so the console's existence isn't revealed; staff without two-step sign-in are sent to Account settings to turn it on. Every console action re-checks all three (active, two-step, permission) and is written to `platform_audit_log`.
- **What each permission opens.**

| Permission | Console |
|---|---|
| `platform.tenant.view` | Dashboard, tenant search and detail |
| `platform.tenant.manage` | Create a tenant, feature and limit overrides |
| `platform.tenant.suspend` | Suspend, reactivate, cancel |
| `platform.billing.view` | Invoices list and the revenue tile |
| `platform.billing.manage` | Extend a trial, retry ZATCA clearance |
| `platform.plan.manage` | Plans and versions (create, edit drafts, publish, archive) |
| `platform.settings.manage` | Seller details, maintenance banner, ZATCA onboarding, staff |
| `platform.audit.view` | Platform activity log |
| `platform.support.request` | Request support access; open an approved session |

- **Staff.** The first super admin is made with `pnpm db:grant-admin`. After that, super admins manage staff in the console. The last active super admin can't be demoted or deactivated.

---

## 5. Approval rights

Approving a request **doesn't need a permission**. The right to approve comes from a **workflow task** assigned by the engine (MODULES O). Resolvers can target role holders. For example, "a holder of the Finance Approver role whose scope contains the subject" uses the role's scope to choose approvers. Separately:
- `workflow.admin` lets a user reassign or cancel tasks, but **not** approve on someone else's behalf.
- **Self-approval is impossible.** The engine skips the requester as an approver and moves to the next level or the fallback.

---

## 6. Default role templates

Legend:
- ✔ = full (view and manage)
- V = view only
- S = includes the sensitive group
- — = none

Default scope: **T** = tenant, **C** = company. Owners can change all of this.

| Area | Account Owner (T) | HR Admin (T) | HR Officer (C) | Payroll Officer (C) | Finance Approver (C) | Manager | Employee | Auditor (T) |
|---|---|---|---|---|---|---|---|---|
| Tenant settings, billing, export | ✔ | settings only | — | — | — | — | — | — |
| Companies, branches, kiosks | ✔ | ✔ | V | V | V | — | — | V |
| Org structure, calendars | ✔ | ✔ | V | V | V | org chart | org chart | V |
| Users and roles | ✔ | ✔ (no owner role) | — | — | — | — | — | V |
| Audit log | ✔ S | ✔ S | — | — | — | — | — | V S* |
| Workflow definitions / admin | ✔ | ✔ | — | — | — | — | — | V |
| Employees (non-sensitive) | ✔ | ✔ | ✔ | V | V | team (limited) | self | V |
| Salary / bank / identity | ✔ S | ✔ S | identity S | salary + bank S | salary V S | — | self | — * |
| Documents | ✔ S | ✔ S | ✔ (identity S) | V | — | — | self | V |
| Shifts and schedules | ✔ | ✔ | ✔ | V | — | team V | self V | V |
| Attendance and overtime | ✔ | ✔ | ✔ | V | V | team V | self | V |
| Leave configuration | ✔ | ✔ | V | V | — | — | — | V |
| Leave records and balances | ✔ | ✔ | ✔ | V | — | team V | self | V |
| Payroll setup, inputs, runs | ✔ S | V S | — | ✔ S | V S | — | own payslips | — * |
| Lock and mark paid | ✔ | — | — | ✔ | — | — | — | — |
| Loans | ✔ S | V S | — | ✔ S | V S | — | self | — * |
| Settlements and EOS rules | ✔ S | V S | — | ✔ S | V S | — | own statement | — * |
| Announcements, HR requests | ✔ | ✔ | ✔ | — | — | — | submit | V |
| Reports | all | all (payroll V S) | employee, attendance, leave | payroll, loans, employee | payroll, loans | team | — | all non-sensitive* |

\* **Auditor:** sensitive groups are **off by default**. The account owner can enable them per assignment (Q11).

**Support access grants** (MODULES A) work like a temporary **read-only** role. Sensitive groups are **excluded** unless the account owner ticks "include sensitive data" when approving the grant.

**As built in Phase 6 (approved 2026-12-08).**
- **Support access.** Platform staff with `platform.support.request` ask for access with a reason and a length (1, 4, 24 or 72 hours). Account owners get an email and decide on the tenant's Support access page; they can revoke at any time. While approved, the staff member has a support membership holding every tenant-scoped `.view` permission (`SUPPORT_VIEW_PERMISSIONS`), the sensitive ones only on opt-in, and no `self.*` or `team.*`. Every page opened is written to the tenant's audit log as `support.view`, and the tenant shows a banner. The membership stops working the moment the grant ends or is revoked.
- **Restricted workspaces.** When a tenant is suspended or cancelled, only account owners can enter, and they keep only `tenant.billing.manage` and `tenant.data.export` (pay, or take their data out). Everyone else gets the "no access" page.
- **Plan features.** A permission whose module isn't in the plan is ignored (§1) and its action returns `FEATURE_DISABLED`.
- **Admin users (D39).** An admin user is a member holding any permission other than `self.*` and `org.chart.view` (the extra permission in the Employee template). The plan's admin-user limit is checked when inviting, assigning a role, accepting an invitation and reactivating a member. *The `org.chart.view` exception is an approved clarification of PRD D39.*
- **Data export.** Each export dataset needs the permission that reads it: members and roles `user.view`, invoices `tenant.billing.manage`, audit log `audit.view`; plus `tenant.data.export`. Every export is audited.

**As built in Phase 7 (approved 2026-12-09).**
- **Organization pages.** Each admin page needs its manage permission: companies `company.profile.manage`, settings versions `company.settings.manage`, branches and geofences `branch.manage`, QR kiosks `kiosk.manage`, departments, teams and the job catalogue `org.structure.manage`, calendars and holidays `org.calendar.manage`. The catalogue has no separate view permissions for these, so "V" in the table above is the read-only org chart (`org.chart.view`). Adding a company needs `company.profile.manage` at tenant scope.
- **Scopes.** A company scope covers that company's branches, kiosks, departments and calendars; a branch scope covers that branch and its kiosks (departments belong to companies, not branches); a department scope covers the department and its sub-departments, with their teams and positions. Outside the member's scope a record answers `NOT_FOUND`. Lists show only what is in scope.
- **Assigning scopes.** The scope chosen must exist and be active, and the grantor's own reach must cover it (rule 1 below). The owner role is assigned at tenant scope only (`errors.roles.ownerTenantWide`). An invitation carries one scope for all its roles.
- **Setup wizard.** Open to account owners and to members holding `company.profile.manage` at tenant scope.

**As built in Phase 8 (approved 2026-12-09).**
- **Read-only organization pages (D48).** `company.view`, `branch.view`, `org.structure.view` and `org.calendar.view` open the organization pages without edit controls. They are in the HR officer, payroll officer, finance approver and auditor templates, so "V" in the table above now means these view permissions (plus the org chart). QR kiosk pairing stays with `kiosk.manage`.
- **Employee records.** `employee.view` shows non-sensitive fields in the member's scope. `team.employee.view` shows a manager's reports, limited to job details. `self.profile.view` shows the member's own record, identity and bank details included. Identity numbers and bank accounts need `employee.identity.view` and `employee.bank.view` for that employee; every such read is audited (§3). The scope is where the employee works today.
- **Hire and changes.** Hiring needs `employee.create` where the employee will work; promotion, transfer, probation decisions, exits and rehire need `employee.lifecycle.manage` both for the employee and for the new placement. Approvals go to the workflow (ARCHITECTURE §22 #1). Editing contacts, dependants, the photo and the profile needs `employee.update`; adding identities and bank accounts needs the matching `.manage`.
- **Import.** `employee.import` for the company imported into. Identity and bank columns are read only for members who hold `employee.identity.manage` or `employee.bank.manage`.
- **Documents.** Reading needs `document.view` for the employee's or company's scope, plus `document.identity.view` or `document.confidential.view` for those categories; a document the reader may not see answers `NOT_FOUND`. Uploading needs `document.upload` and the same view rights; deleting needs `document.delete` and a reason. Categories need `document.category.manage`. Employees see their own documents with `self.document.view` and upload what HR requested with `self.document.upload_requested` (D46).
- **Self-service invitations (D46).** Inviting an employee needs `employee.update` for that employee; the account gets the Employee role, so it counts as an admin user only if more roles are added later.
- **Organization heads.** Branch managers need `branch.manage` for the branch; department heads and team leads need `org.structure.manage` for the department.

**As built in Phase 9 (approved 2026-12-09).** No permissions were added. This is how the existing ones apply:

- **Shifts and rotations.** `shift.manage` for the company adds, edits, versions and deactivates shifts and rotation patterns. `schedule.view` (or `shift.manage`, which implies it) lists them.
- **Schedules.** `schedule.assign` is checked at each employee's current position for assigning, ending or withdrawing a schedule, overrides and extra punch branches. A bulk assignment by branch or department also needs it for that branch or department. The schedule grid shows employees in `schedule.view` scope, plus a manager's reports with `team.schedule.view` (read only).
- **Attendance.** The board and an employee's days need `attendance.view` in scope, or `team.attendance.view` for a manager's reports (read only). Manual punches, voids and the review of flagged punches need `attendance.manual.create` for the employee. The review queue lists only employees in that scope. `attendance.recalculate` re-runs a range of days (at most 62).
- **Overtime.** `overtime.view` in scope (or `team.attendance.view`) lists records. `overtime.manage` requests and submits overtime for someone else. Employees request and submit their own with `self.attendance.correction`. Approving is the workflow's job (D51), not a permission.
- **Self-service.** `self.attendance.punch` covers web check-in, and only when the company has turned it on (D49). `self.attendance.view` shows the member's own days, schedule and overtime. `self.attendance.correction` covers correction requests and their evidence upload.
- **Correction evidence.** The file opens from the approval request, through a short-lived signed link. Only the requester, the request's assignees and holders of `workflow.admin` can open it. Each view or download is audited.
- **Who sees what.** Outside every one of these routes, the employee answers `NOT_FOUND`. The scope is where the employee works today (as in Phase 8).
- **Kiosk display.** It holds no member session. The paired device authenticates with its station credential, which is stored hashed. It can only fetch its own rotating QR token.
- **Plan.** Every page and action also needs the `shifts` or `attendance` module in the tenant's plan. Navigation hides what the plan leaves out.

**As built in Phase 10 (approved 2026-12-10).** No permissions were added. This is how the existing ones apply (ARCHITECTURE §24 #13):

- **Reading someone's leave.** Balances, the ledger and requests need one of:
  - `leave.view` at the employee's current position (HR, scoped);
  - `team.leave.view` for a manager's reports (read only);
  - `self.leave.view` for the member's own record.

  Outside these, the employee and their requests answer `NOT_FOUND`.
- **The leave list and calendar.** They show only the employees the member can read. The calendar also allows `leave.calendar.view` at the employee's position.
- **Requesting.**
  - `self.leave.request`: for oneself.
  - `leave.request.onbehalf` at the employee's position: for someone else.

  The workflow still never routes a request to the person who submitted it, so it can fail with "no approver" when that person is the only one who could approve.
- **Withdrawing, cancelling, changing (D53).**
  - Only the requester withdraws a pending request.
  - The employee (or whoever may request for them) asks to cancel approved leave that hasn't started. The workflow approves the cancellation.
  - Cutting leave short, or cancelling it once it has started, needs `leave.request.onbehalf` at the employee's position, plus a reason.
- **Approving.** The workflow does it (manager, then HR for more than 5 days); it isn't a permission.
- **Balances.** `leave.balance.adjust` at the employee's position: manual adjustments (with a note) and the opening-balance import. The import checks every row's employee against it.
- **Types and policies.**
  - `leave.type.manage` for the company: add and edit leave types.
  - `leave.policy.manage` for the company: add, edit, version and assign policies.

  Either one, or `leave.view`, lets the member read them.
- **Attachments.** A request's attachment opens like correction evidence: through a short-lived signed link, for the requester, the request's assignees and holders of `workflow.admin`. Every view is audited.
- **Delegates.** The request form offers only colleagues from the same department (or branch, when there is no department), by name and number.
- **Plan.** Every page and action also needs the `leave` module. Without it, overtime can only be paid (D52).


**As built in Phase 11 (approved 2026-12-11).** No permissions were added. This is how the existing ones apply (ARCHITECTURE §25 #12):

- **Company scope.** `payroll.view`, `payroll.setup.manage`, `payroll.input.manage`, `payroll.run.process`, `payroll.run.lock`, `payroll.adjustment.manage` and `payroll.export.payment` apply to whole companies. A run, its register and its payslips answer `NOT_FOUND` outside them.
- **Salaries (D58).** `employee.salary.view` reads salaries and `employee.salary.manage` sets them, at the employee's position. The employee's Pay tab also shows payslips to `payroll.view` holders.
- **Runs (D57).** `payroll.run.process` creates, calculates and submits; the workflow's approver (Finance Approver, else HR Admin, else the account owners) approves; `payroll.run.lock` locks, marks paid and reverses. Nobody approves a run they submitted.
- **Payment file.** Needs `payroll.export.payment` and `employee.bank.view`. Every download is audited.
- **Payslips.** `self.payslip.view`: the member's own published payslips, without the employer's costs.
- **Loans (D59).** `self.loan.request` and `self.loan.view` for oneself; `loan.view` and `loan.manage` at the employee's position (`loan.manage` pays out and requests schedule changes); `loan.type.manage` for the company's loan types.
- Pages, navigation and actions also need the `payroll` or `loans` module in the plan.

**As built in Phase 12 (approved 2026-12-11).** No permissions were added. This is how the existing ones apply (ARCHITECTURE §26):

- **Settlements.** `settlement.view` reads settlements, the provision and the liability report at the employee's position; `settlement.calculate` calculates, adds manual lines, submits, locks, marks paid and reverses; `settlement.override` overrides a line with a reason. Both imply `settlement.view`. The approver (D62) comes from the workflow and never approves their own submission.
- **Rules.** `eos.ruleset.manage` copies, versions and activates the company's rule sets; `settlement.view` holders can read them.
- **Former employees.** An exited member keeps only `self.payslip.view` (payslips and the settlement statement once locked) for the company's `exitedAccessDays`, then nothing. Account owners aren't limited.
- Pages, navigation and actions also need the `settlements` module in the plan.

**As built in Phase 13 (approved 2026-12-12).** No permissions were added. This is how the existing ones apply (ARCHITECTURE §27):

- **Self-service.** `self.profile.request_change` asks for a change to one's contact details, emergency contacts or dependants (D65); HR approves it through the workflow. `self.hr_request.submit` submits and withdraws one's own HR requests and downloads their response.
- **HR requests (D66).** `hr_request.view` reads requests at the employee's position; `hr_request.fulfil` uploads the response; `hr_request.type.manage` manages the company's types. The approver is the HR Admin role.
- **Announcements.** Members read and acknowledge the announcements aimed at them. `announcement.manage` creates, edits and deletes them within the member's reach; tenant and role audiences need a tenant-wide grant.
- **Team (Module N).** `team.dashboard.view` shows the team view, `team.report.view` the team report and its Excel file (D68). Both cover the member's reporting line only; attendance and leave figures also need `team.attendance.view` and `team.leave.view`.
- **Bulk approve (D67)** acts only on the member's own open tasks, each checked as if decided alone.
- Pages and navigation also need the `engagement` module for announcements.

**As built in Phase 14 (approved 2026-12-12).** No permissions were added. This is how the existing ones apply (ARCHITECTURE §28):

- **Delegation (D69).** `self.delegation.manage` delegates one's own approvals; `workflow.admin` sets or revokes anyone's, including one's own. A delegate never receives a payroll run, payroll adjustment, loan or settlement task unless they hold the matching view permission (`payroll.view`, `loan.view`, `settlement.view`). The delegate decides in their own name; the history records the approver they acted for.
- **Escalation (D70)** needs no permission: the worker moves the task, and the new assignee's right to approve comes from the task.
- **Designer.** `workflow.definition.manage` lists, edits, publishes and turns off flows.
- **Preferences.** Every member manages their own; nobody can see or change another member's.
- Push devices are the user's own rows (`own_rows`).

**As built in Phase 15 (approved 2026-12-12).** No permissions were added. The mobile app (D74) shows a screen when the member holds its permission and the plan has its module; the API checks the same permissions as the web:

- **Attendance:** `self.attendance.punch` (punch buttons and QR scan), `self.attendance.view`, `self.attendance.correction`.
- **Leave:** `self.leave.view`, `self.leave.request`; "Who's away" needs `team.leave.view` or `leave.calendar.view`.
- **Pay and documents:** `self.payslip.view`, `self.document.view`, `self.document.upload_requested`, `self.loan.view`, `self.loan.request`.
- **Requests:** `self.hr_request.submit`.
- **Team:** `team.dashboard.view`.
- **Approvals** shows for team leads and anyone with an open task; deciding needs the task, as on the web.
- Notifications, preferences, settings and announcements (with the `engagement` module) are open to every member.

**As built in Phase 16 (approved 2026-12-13).** No permissions were added. How the report permissions apply (ARCHITECTURE §30):

- Each report needs its permission and its data's module: employee, document and demographic reports `report.employee.view`; attendance and overtime `report.attendance.view`; leave `report.leave.view`; payroll, final settlement and end-of-service provision `report.payroll.view`; loans `report.loan.view`; turnover and tenure `report.turnover.view`; the dashboard `report.analytics.view`.
- Rows are limited to the scope of the member's assignment of that report permission (department scopes include sub-departments). Filters only narrow it.
- Money (overtime cost, leave liability, payroll cost) needs `report.payroll.view` and shows only on rows within its scope (D78). Identity and confidential documents need `document.identity.view` and `document.confidential.view`; identity-record expiry needs `employee.identity.view`; full IBANs need `employee.bank.view`, each within its scope.
- Exports need `report.export` and are refused to support sessions. The worker checks the member's permissions again when it builds the file. Each member sees and downloads only their own exports.
- Views of payroll and loan reports, views that show money, export requests and downloads are audited.

---

## 7. Integrity rules

1. **No privilege escalation:** a user can only grant permissions they hold, at a scope no wider than their own. Account owners are the exception. Two clarifications (Phase 5):
   - **Self-service permissions** (`self.*`) reach only the grantee's own record. They never widen anyone's access, so anyone who may assign roles can grant them. Without this, an HR admin could not give a new hire the Employee role.
   - **Team permissions** (`team.*`) can be granted by a holder of the same permission, or by a member who holds the matching tenant-wide permissions **at tenant scope**. For example, `employee.view` covers `team.employee.view`. `team.dashboard.view` needs employee, attendance and leave view, and `team.report.view` needs the employee, attendance and leave reports. The mapping lives in `REPORTING_COVERED_BY` in `@dmhr/permissions`. With this, the HR admin template can grant every default role except Account owner and Payroll officer.
2. **At least one active account owner** per tenant (enforced in the transaction).
3. **No owner-role edits by non-owners.** Only account owners can assign the owner role.
4. **Deactivation is immediate:** deactivating a membership revokes its sessions in that tenant (ARCHITECTURE §7.2).
5. **Every grant or revoke** of a role or assignment is audited with before and after values.
6. **The permission catalogue only changes through migrations.** Unknown codes are rejected when roles are saved.

---

## 8. Tests (see TESTING.md §4)

- A **permission matrix suite** runs every DAL operation against every default role at in-scope, out-of-scope and other-tenant targets, and compares the results with a checked-in expectation table.
- **Field-level suite:** rendering DTOs without the sensitive permissions must not include the sensitive keys.
- **Escalation suite:** attempts to grant permissions you don't hold, or a wider scope than yours, are rejected.
