# Dm HR — Module Requirements

| | |
|---|---|
| Version | 1.0 (approved 2026-12-08) |
| Date | 2026-12-08 |
| Related | [PRD.md](PRD.md), [CALCULATIONS.md](CALCULATIONS.md) |

Each module has these parts: **purpose**, **features**, **business rules**, **states** (where relevant), **key permissions**, and **acceptance criteria (AC)**. Permission codes are indicative; the final catalogue goes in PERMISSIONS.md (Phase 2).

Rules that apply to every module:
- Every tenant-owned record carries `tenantId`. Every read and write is scoped on the server (PRD §3.4).
- Every mutation validates its input with Zod on the server, checks permission and scope, and writes an audit entry.
- Every list is paginated, sortable and filterable on the server, and respects the user's scope.
- All user-facing text and seeded reference data exist in Arabic and English.
- AC-X1 (applies to every module): a user from tenant A who sends the ID of a tenant B record to any action or endpoint gets *not found*. The test suite covers this for each module.

---

## A. SaaS Administration (platform level)

**Purpose:** lets Dm HR staff run the platform: customers, plans, billing, feature access and platform health.

**Features**
- Super-admin dashboard: tenant count by status, MRR, trials ending soon, past-due accounts, signups, recent platform events.
- Tenant management: search and view tenants, view usage, activate, suspend (with a reason), reactivate, cancel, extend a trial, change plan, set feature overrides, resend the owner invitation.
- Customer registration: self-service signup (decision D11) creates the user, tenant, first company and a trial subscription, then sends email verification. A super admin can also create a tenant manually.
- Subscription plans: create, version and archive plans; per-employee price; billing interval; included features; usage limits.
- Subscription management: upgrade and downgrade with proration, cancel at period end, the trial → paid transition.
- Billing and invoices: invoice generation, VAT 15%, payment status, payment-provider webhooks, dunning (PRD §4).
- Usage limits and feature access (PRD §4).
- Platform settings: default presets (leave types, holidays, social-insurance scheme, end-of-service rule set, document categories), email templates, maintenance banner.
- Platform activity log: every super-admin action, tenant lifecycle event and support-access grant.
- Support access: a super admin requests time-limited access to a tenant, the tenant's account owner approves it, every action during the session is audited, and the access expires automatically (decision D8).

**Business rules**
- Platform users are completely separate from tenant roles. A tenant role never grants platform access.
- Super-admin login requires 2FA.
- A downgrade that would exceed the new plan's limits is blocked, and the screen lists what must be reduced first.
- Suspending a tenant never changes or deletes tenant data.

**States:** tenant lifecycle as in PRD §3.3. Subscription: `trialing, active, past_due, suspended, cancelled`.

**Key permissions:** `platform.tenant.*`, `platform.plan.*`, `platform.billing.*`, `platform.settings.*`, `platform.audit.view`, `platform.support.request`.

**AC**
1. Signup → verify email → land in the onboarding wizard with a 14-day trial. The account owner role is assigned.
2. A suspended tenant's employees can't log in. The account owner sees only the billing and export pages.
3. With a feature disabled for a tenant, that module's routes, Server Actions and API endpoints all return *forbidden*, even when called directly.
4. Hitting the employee limit blocks adding an employee, with an upgrade prompt. Existing employees are unaffected.
5. Support access without the account owner's approval is impossible. Access expires on time and every action is logged.

---

## B. Company Management

**Purpose:** set up the legal entities and branches inside a tenant.

**Features**
- Company (legal entity): Arabic and English names, CR number, VAT number, address, logo, default currency (SAR), work week, time zone, fiscal year start, employee-number format.
- Several companies per tenant, within the plan limit.
- Company settings: payroll proration method, daily-rate divisor, grace periods, overtime rules, attendance methods allowed, assignment of the leave, social-insurance and end-of-service rule sets.
- Branches: names, address, time zone, geofences (one or more circles), QR stations, work calendar, branch manager.
- Onboarding wizard: company → branches → departments → leave and holiday presets → invite admins → import employees.

**Business rules**
- CR number is unique within the tenant. The employee-number sequence is per company and has no gaps on creation (numbers are allocated inside a transaction).
- A company or branch with active employees can't be deleted, only deactivated.
- The logo is stored privately and served through a signed URL. Allowed formats PNG and JPG (D44: SVG is left out for now). Maximum 2 MB.

**Key permissions:** `company.profile.manage`, `company.settings.manage`, `branch.manage`.

**AC**
1. A tenant with two companies keeps separate employee-number sequences, payroll settings and payroll runs for each.
2. Deactivating a branch with active employees is blocked, and the screen lists those employees.

---

## C. Organization Management

**Purpose:** model how the organization is structured.

**Features**
- Departments (nested), teams, positions, designations (job titles), grades (with optional salary bands).
- Reporting hierarchy: each employee's direct manager (effective-dated through the employment record). Department heads.
- Organizational chart: an interactive tree built from the reporting hierarchy (filter by company, department or branch; search; export to PDF).
- Work calendars: working days, public holidays per calendar (Saudi preset, confirmed yearly), assigned to a company or branch.

**Business rules**
- The reporting hierarchy can't contain a cycle. Assigning a manager is checked for cycles inside the transaction.
- Moving a department keeps its history. Employees' department assignments are effective-dated.
- A grade salary band produces a warning, not a block, when a salary falls outside it.

**Key permissions:** `org.department.manage`, `org.position.manage`, `org.grade.manage`, `org.calendar.manage`, `org.chart.view`.

**AC**
1. Setting A as B's manager when B already manages A is rejected with a clear message.
2. The org chart shows the hierarchy as of a chosen date.

---

## D. User and Permission Management

**Purpose:** control who can log in and what they can do.

**Features**
- Invite users by email (phone postponed, D31), activate and deactivate memberships, link a membership to an employee record.
- Roles: default role templates (PRD §2.2), custom roles, cloning a role.
- Granular permissions (`module.resource.action`), grouped in the UI by module, with sensitive groups highlighted.
- Role assignment with a scope: tenant, company, branch or department. Plus the implicit "own reporting line" (managers) and "self" (employees) scopes.
- Login history (time, IP, device, outcome) and per-user activity history drawn from the audit log.
- Session management: users see and revoke their own sessions; admins can revoke a user's sessions.
- Optional 2FA for tenant users, which the tenant can make mandatory for chosen roles.

**Business rules**
- A tenant must always keep at least one active account owner.
- Deactivating a membership revokes that user's sessions in that tenant immediately.
- Granting a permission you don't hold yourself, or over a scope wider than your own, is forbidden. This prevents privilege escalation.
- Nobody can approve their own request, regardless of permissions.

**Key permissions:** `user.invite`, `user.manage`, `role.manage`, `role.assign`, `audit.login.view`.

**AC**
1. An HR officer scoped to Branch X sees only Branch X employees in every list, report, export and search, and gets *not found* for others.
2. A user can't create a role containing permissions they don't hold.
3. A user's role changes take effect on their next request, without them logging in again.

---

## E. Employee Management

**Purpose:** the complete employee record and its lifecycle.

**Features**
- **Profile:** employee number, Arabic and English full names (first, father, grandfather, family), photo, gender, date of birth, marital status, nationality, Saudi/non-Saudi, national ID or Iqama number and expiry, passport number and expiry, social-insurance registration date (cohort; CALCULATIONS §8).
- **Contact:** work and personal email, mobile, address.
- **Emergency contacts** and **dependants** (name, relationship, date of birth, ID number).
- **Employment details (effective-dated):** company, branch, department, team, position, designation, grade, manager, employment type (full-time, part-time, temporary), employee category, work calendar, shift-assignment link, hire date, probation end, contract link.
- **Salary information:** the salary-structure assignment (module J), visible only with the salary permission. Bank name and IBAN (IBAN validated; sensitive).
- **Contracts:** type (fixed-term or open-ended), start and end dates, probation period, notice periods, the signed document (module F). Renewal history.
- **Probation:** an end date calculated from the contract (preset limits per CALCULATIONS §10 row 9), reminders, a confirm/extend/end decision through the workflow.
- **Lifecycle events:** hire, confirmation, promotion, transfer (branch, department or company), salary change, resignation, termination (with an exit reason mapped to an end-of-service factor), rehire. Each event creates effective-dated records and an entry on the history timeline.
- **Import:** bulk import of employees from an Excel template with row-level validation and a dry-run preview.
- **Employee history:** a timeline of every event and field change (from the audit log), filtered by the viewer's permissions.

**Business rules**
- Employee numbers are unique per company. National ID and Iqama numbers are unique per tenant among active employees.
- Effective-dated records can't overlap or leave gaps for the same employee. This is enforced in the database.
- Resignation and termination need an exit date, a reason and the workflow, and they start the final settlement (module L).
- A rehire creates a new employment period on the same person record. Earlier periods stay unchanged.
- A change to a past effective date that touches a locked payroll period is blocked. An adjustment is needed instead.
- Ramadan reduced hours are handled by schedule assignment. **Dm HR does not store religion** (PRD §12.2).

**States:** `pre-boarding → probation → active → on notice → exited`. Rehire starts a new period.

**Key permissions:** `employee.view`, `employee.create`, `employee.update`, `employee.salary.view`, `employee.salary.update`, `employee.bank.view`, `employee.identity.view`, `employee.lifecycle.manage`, `employee.import`.

**AC**
1. A user without `employee.salary.view` gets no salary data from any route, API, report or export. The data isn't in the HTML or the network response either.
2. A transfer dated the 15th shows the old department before the 15th and the new one from the 15th, in reports run for either date.
3. An Excel import with errors shows every error by row and imports nothing until the file is valid (all or nothing).

---

## F. Document Management

**Purpose:** store employee and company documents securely, and track when they expire.

**Features**
- Document categories (bilingual): Saudi preset includes national ID, Iqama, passport, visa, contract, certificates, driving licence, medical insurance card. Each category has optional expiry tracking and a permission level.
- Upload, replace (new version), view, download and delete (soft delete with a reason).
- Expiry dates (Gregorian or Hijri entry), status (valid, expiring, expired), configurable reminder offsets (preset 60, 30 and 7 days before expiry), plus a reminder on the expiry date.
- An expiry dashboard and report.
- Document history: versions, uploads, views and downloads (all audited).
- Employees can upload documents that HR requested (self-service).

**Business rules**
- Files sit in **private** S3-compatible storage. Access only through a signed URL valid for ≤ 5 minutes, issued after a permission check.
- Allowed file types are restricted by type and by checking the file's content (magic bytes). Maximum 20 MB per file. Every upload is scanned for malware before it can be used; an infected file is refused and the refusal audited (Phase 17, D81).
- Category permissions apply. For example, identity documents need `employee.identity.view`.
- Storage used counts toward the plan's storage limit.

**Key permissions:** `document.view`, `document.upload`, `document.delete`, `document.category.manage`; category-level sensitive permissions.

**AC**
1. A copied signed URL stops working after it expires. A guessed object key can't be fetched.
2. An Iqama expiring in 30 days sends reminders to the configured recipients (HR, the employee, the manager) by the configured channels, exactly once per offset.

---

## G. Attendance Management

**Purpose:** record and evaluate attendance. Calculations: CALCULATIONS §4.

**Features**
- **Check-in and check-out** from mobile (GPS + geofence; rotating QR) and from the web, if the company allows web check-in (preset: off for employees).
- **GPS and geofencing:** one or more circular geofences per branch. Employees can be allowed several branches.
- **QR attendance:** branch kiosk display (a web page in kiosk mode) showing rotating signed codes (decision D13). The employee scans the code with the mobile app.
- **Manual attendance:** HR enters attendance with a reason (audited).
- **Breaks:** start and end punches (if the company enables break punches).
- **Correction requests:** an employee asks to add or change punches, with a reason and an optional attachment, through the workflow. Approval triggers recalculation.
- **Calculated results:** late arrivals, early departures, absences, short time, overtime candidates, out-of-fence flags.
- Daily attendance board for HR and managers: present, late, absent and on leave right now.
- Attendance reports (module Q).

**Business rules**
- The server timestamp is authoritative. Duplicate punches inside a configurable window (preset 2 min, D56) are ignored.
- The attendance days of a locked payroll period can't be changed. Corrections that affect them produce payroll adjustments in the next open period.
- Out-of-fence and mock-location punches are flagged and handled per company setting (CALCULATIONS §4.2).
- Attendance on approved leave days or holidays is recorded and then evaluated as rest-day or holiday overtime.

**Key permissions:** `attendance.punch.self`, `attendance.view`, `attendance.manual.create`, `attendance.correction.request`, `attendance.correction.approve`, `attendance.kiosk.manage`.

**AC**
1. All three cases ATT-01, ATT-02 and ATT-03 produce exactly the documented results.
2. A check-in 300 m from a 100 m geofence (accuracy 20 m) is rejected under the preset setting, with a clear message in the user's language.
3. A QR token from 2 minutes earlier is rejected. Re-using a valid token for the same employee is rejected.

---

## H. Shift Management

**Purpose:** define when employees are expected to work.

**Features**
- **Shift types:** fixed, night (crosses midnight), split (2+ segments). Flexible core-hours shifts are not in v1 (D18).
- **Per shift:** start and end times, breaks (paid or unpaid, fixed or floating), grace periods, minimum overtime block, early check-in allowance.
- **Rotating patterns:** a sequence of shifts and rest days over an N-day cycle (for example 4 on, 4 off).
- **Schedules:** weekly and monthly schedule views, bulk assignment to employees, departments or branches, with effective dates.
- **Holidays and rest days** come from the work calendar. A holiday overrides the schedule.
- **Ramadan schedules:** a reduced-hours schedule applied to selected employees or groups for the Ramadan dates (preset 6 h/day, CALCULATIONS §10 row 11). It is assigned explicitly, without storing religion.
- Changes to a schedule after it is published notify the affected employees.

**Business rules**
- An employee has exactly one effective schedule per date. Overlapping assignments are rejected.
- Changing a shift definition creates a new version. Past attendance keeps being evaluated against the version that applied then.

**Key permissions:** `shift.manage`, `shift.assign`, `schedule.view.team`, `schedule.view.self`.

**AC**
1. A 4-on-4-off rotation starting 2026-03-01 produces the right working and rest days for any later date.
2. During Ramadan, employees on the Ramadan schedule get 6-hour expected time, and overtime is calculated against it.

---

## I. Leave Management

**Purpose:** leave entitlements, requests and balances. Calculations: CALCULATIONS §6.

**Features**
- **Leave types:** Saudi presets (annual, sick, maternity, paternity, marriage, bereavement, Hajj, exam, Iddah, unpaid, emergency, compensatory) and company-defined types. Each has: paid percentage or tiers, unit (days or half days, or hours for compensatory leave), counting basis (working or calendar days), eligibility, documents required, maximum per request and per year, whether it can be requested in advance.
- **Leave policies:** accrual method and rate, entitlement steps by service, leave year, carry-forward and expiry, negative-balance rule, encashment rule. Assigned by company, branch, grade or employee category, with effective dates.
- **Balances:** a ledger-based balance with breakdown (opening, accrued, used, pending, adjusted, carried, expired, encashed). Projected balance for a future date.
- **Applications:** date range, half-day option, reason, attachments, a contact during leave, an optional replacement/delegate. The number of days is computed using the work calendar and schedule.
- **Approvals** through the workflow engine. Employees can cancel pending or approved leave that hasn't started; cancelling after the start needs HR.
- **Leave calendar:** team, department and company views. Bilingual, RTL-aware.
- **Leave history and reports.**
- Admin adjustments (with a reason, audited), opening-balance import.

**Business rules**
- Requests that overlap existing leave are rejected.
- Pending days are reserved against the balance when the request is submitted, and released when it is rejected or cancelled.
- Approval-time re-check: the balance is checked again when the request is approved.
- Leave that falls inside a locked payroll period can't be changed. Corrections go through payroll adjustments.

**Key permissions:** `leave.request.self`, `leave.request.onbehalf`, `leave.approve` (through the workflow), `leave.type.manage`, `leave.policy.manage`, `leave.balance.adjust`, `leave.calendar.view.team`.

**AC**
1. LV-01, LV-02 and LV-04 ledger results match exactly.
2. A request for 5 working days that spans a weekend and a public holiday deducts only the working days inside the range.
3. Two simultaneous requests can't together exceed the balance. The check is concurrency-safe.

---

## J. Payroll Management

**Purpose:** accurate monthly payroll with full audit trail and immutability once locked. Calculations: CALCULATIONS §3, §5, §7, §8.

**Features**
- **Salary components:** earning or deduction; fixed or variable; flags for wage-base membership (basic, fixed gross, contributory, EOS, encashment, loan cap); taxable flag reserved for later markets.
- **Salary structures:** templates of components (for example basic + housing 25% + transport 10%), with amounts as fixed values or percentages of other components. Assigned to employees with effective dates.
- **Allowances, fixed deductions, variable deductions, bonuses, commissions:** variable items are entered per period manually or imported from Excel.
- **Overtime:** approved overtime from attendance (module G) flows in automatically.
- **Absence deductions:** absences and unpaid leave from attendance and leave flow in automatically.
- **Social-insurance contributions:** the configurable scheme (decision D17), with the employee share as a deduction and the employer share as a cost.
- **Payroll periods:** monthly per company (decision D9), with cut-off dates for attendance and leave inputs.
- **Payroll processing:** runs as a background job with progress shown. A pre-run checklist covers missing salary assignments, unapproved attendance corrections, employees without bank details, and leave or attendance waiting for approval.
- **Review:** compare with the previous period, view each employee's lines, see variance highlights.
- **Adjustments:** one-off earnings or deductions, including corrections to earlier locked periods.
- **Approval** through the workflow, then **locking** (CALCULATIONS §7.2). Reversal runs and off-cycle runs.
- **Payslips:** bilingual PDF generated with headless Chromium, stored immutably, published to the employee portal when the run is locked or released (configurable). Employees are notified.
- **Payroll history and reports:** register, component summary, cost by department, variance, social-insurance contribution report.
- **Payment export:** a generic net-pay register with IBAN (CSV/Excel), not WPS (PRD Q9). Runs can be marked as paid.

**Business rules**
- Only one open (non-locked) regular run per company per period.
- Changing inputs (attendance, leave, salary) after calculation marks the run *stale*, and it must be recalculated before approval.
- The deduction cap and negative-net checks block approval (CALCULATIONS §7.1).
- Payroll records are immutable once locked, enforced in the application and by a database trigger.
- Payroll data is visible only with payroll permissions within the user's scope. Payslips are visible to the employee they belong to.

**States:** run: `draft → calculated → in_review → approved → locked → paid`. Plus `stale` and `reversed`.

**Key permissions:** `payroll.component.manage`, `payroll.structure.manage`, `payroll.input.manage`, `payroll.run.process`, `payroll.run.approve` (through the workflow), `payroll.run.lock`, `payroll.adjustment.manage`, `payroll.payslip.view`, `payroll.report.view`.

**AC**
1. PAY-01, PAY-02, PAY-03 and SI-01 to SI-04 produce exactly the documented lines.
2. Any attempt to change a locked run, whether from the UI, a Server Action, the API or SQL through the application's database role, fails.
3. A reversal run plus a recalculated run leaves an audit trail linking all three runs.
4. Running payroll for 1,000 employees meets the PRD §12.4 target.

---

## K. Loans and Advances

**Purpose:** employer loans and salary advances, recovered through payroll. Calculations: CALCULATIONS §9.

**Features**
- **Loan types** (configurable): maximum amount (fixed or as a multiple of salary), maximum installments, minimum service, how many concurrent loans are allowed.
- **Request**, then the workflow approval, then **disbursement** (recorded), then the **repayment schedule**.
- **Salary advances:** recovered in the next period or in installments.
- **Installments** are deducted automatically in payroll. Skipping or deferring needs approval and creates a new schedule version.
- **Outstanding balance** and **loan history** views. Early settlement.
- **On exit:** the balance moves into the final settlement.

**Business rules**
- The installment cap check from LN-02 runs when the loan is requested (block, or allow with documented consent, per company setting).
- Paid installments are never changed. Corrections go through payroll adjustments.

**Key permissions:** `loan.request.self`, `loan.manage`, `loan.approve` (through the workflow), `loan.report.view`.

**AC**
1. LN-01 schedule matches. The sum of installments always equals the principal.
2. Deferring one installment moves it and all later ones by one period without changing the total.

---

## L. End-of-Service and Final Settlement

**Purpose:** calculate and document what an exiting employee is owed. Calculations: CALCULATIONS §2 and §11.

**Features**
- **Exit details:** exit type (resignation, termination with an Art. 80 flag, contract expiry, mutual agreement, death, disability, other), reason, notice served or not, last working day.
- **End-of-service rule sets:** the Saudi preset plus custom sets (decision D12). Effective-dated, can be copied.
- **Calculations:** service duration with exclusions, the end-of-service award with the exit-reason factor, leave encashment, unpaid salary, notice compensation, loan and advance recovery, manual lines.
- **Final settlement statement:** a bilingual PDF with a breakdown of every line and the formula inputs, through the workflow approval, then locking, then marking as paid.
- **Provision preview:** an "if this employee left today" estimate for HR. Accrued end-of-service liability report by company and department.

**Business rules**
- Every line keeps its inputs (wage base, service duration, factor) so the statement can be audited.
- Overriding a line requires a reason and the `settlement.override` permission, and is audited.
- After approval the employee's status becomes *exited* when the last working day has passed, and their access to self-service is limited to payslips and settlement documents for a configurable period (preset 90 days).

**Key permissions:** `settlement.calculate`, `settlement.override`, `settlement.approve` (through the workflow), `settlement.view`.

**AC**
1. EOS-01 to EOS-08 and FS-01 match exactly.
2. Changing the rule set after a settlement is locked doesn't change the locked statement.

---

## M. Employee Self-Service Portal (web and mobile)

**Features:** a dashboard (today's attendance status, leave balances, pending requests, latest payslip, announcements, document expiry alerts); profile (view; changes to selected fields go through an approval request); attendance (punch, history, corrections); leave (balances, apply, cancel, history); payslips; documents (view, upload what was requested); HR requests; announcements; notifications.

**HR requests:** company-defined request types (for example salary certificate, experience letter, general request), each with an optional form schema, routed through the workflow, and fulfilled by HR uploading a response document (PRD Q8).

**Announcements:** created by HR, targeted at the tenant, a company, branch, department or role, with publish and expiry dates and an optional read acknowledgement.

**AC:** an employee sees only their own data. Every page works in Arabic RTL and English LTR on mobile and desktop widths.

---

## N. Manager Portal

**Features:** a team dashboard (present, late, absent and on leave today; pending approvals; upcoming leave; probation endings; document expiries in the team); team attendance; approvals inbox (leave, corrections, overtime, loans, HR requests) with bulk approval where safe; team reports.

**Rule:** a manager's scope is their reporting line: direct reports by default, or all levels below them (a company setting).

**AC:** a manager can't see employees outside their reporting line, even by changing a URL or a filter.

---

## O. Approval Workflow Engine

**Purpose:** one engine for every approval (decision D15: the core arrives in Phase 5; delegation, escalation and the designer UI in Phase 14).

**Concepts**
- **Workflow definition** (per tenant and company, per subject type): an ordered list of **steps**, with **conditions** that select a definition or skip a step. Conditions use attributes of the subject, for example leave days > 5, loan amount > 10,000, the employee's department or grade, the requester's role.
- **Step:** an approver resolver plus a mode:
  - Resolvers: direct manager; the manager *N* levels up; department head; a role within the subject's scope; a named user.
  - Modes: single, parallel-all, parallel-any.
- **Instance:** created when a subject is submitted. Stores a snapshot of the definition version it uses.
- **Task:** an assignment to an approver. **Action:** approve, reject (reason required), request changes, reassign, delegate, cancel (by the requester), escalate (by the system).

**Features**
- Sequential, parallel and conditional approvals.
- **Delegation:** an approver delegates to another user for a date range, for all or selected subject types. The task shows who acted on whose behalf.
- **Reassignment** by an admin, with a reason.
- **Escalation:** a step's SLA (hours) passes → reminder, then escalation to the next resolver or a role.
- **Cancellation** by the requester while pending. **Withdrawal** after approval is a new request type (for example leave cancellation).
- **Approval history:** an immutable timeline per subject.
- **Fallback:** if no approver can be resolved (for example, the manager position is empty), the task goes to the configured fallback role (preset: HR administrator).

**Rules**
- **Self-approval is prevented:** if the resolved approver is the requester, the step goes to the next level up or the fallback.
- A definition change applies to new instances only.
- Approval actions are idempotent and concurrency-safe. A task can be completed only once.
- Every action notifies the requester and the next approvers (module P).

**Subjects in v1:** leave request, leave cancellation, attendance correction, overtime, payroll run, payroll adjustment, loan or advance, loan schedule change, final settlement, employee lifecycle events (confirmation, promotion, transfer, resignation, termination), profile change, HR request.

**AC**
1. Two-step leave approval (manager, then HR) for > 5 days, one step for ≤ 5 days. Each condition path is tested.
2. Parallel-any: the first approval completes the step and the other task is closed automatically.
3. A delegated approval records both the delegate and the original approver.
4. A requester who is their own manager is never asked to approve their own request.

---

## P. Notifications

**Channels:** in-app (real time over Socket.IO, with an inbox and unread count), email (Nodemailer, bilingual templates), mobile push (Expo). Each user has preferences per category and channel. Security notifications are mandatory.

**Event matrix (v1)**

| Event | Recipients | Default channels |
|---|---|---|
| Approval task assigned, reminder, escalated | Approver | In-app, push, email |
| Request approved, rejected or changes requested | Requester | In-app, push, email |
| Document expiring or expired | Employee, HR, manager (configurable) | In-app, email |
| Late check-in, missed check-in or check-out | Employee (manager optional) | Push, in-app |
| Payslip published | Employee | Push, in-app, email |
| Payroll run awaiting approval, locked | Payroll roles | In-app, email |
| Probation ending, contract expiring | HR, manager | In-app, email |
| Announcement published | Targeted audience | In-app, push |
| Schedule changed | Affected employees | Push, in-app |
| Account security (new login, password changed, 2FA changed) | User | Email (mandatory) |
| Subscription: trial ending, payment failed, suspended | Account owner | Email, in-app |

**Rules:** notifications are created inside the same transaction as the event (outbox pattern) and delivered by the worker with retries. Each message is rendered in the recipient's language. Delivery status is recorded.

**AC:** after a temporary email-provider failure the email is retried and delivered once. A user who turns off push for a category gets no pushes for it.

---

## Q. Reports and Analytics

**Rules for every report:** date-range filters (custom and preset ranges), organization filters (company, branch, department), results limited to the user's scope and permissions, export to **Excel** (exceljs) and **PDF** (headless Chromium with correct Arabic), large exports run as background jobs and the user is notified when the file is ready, exports are audited.

**Catalogue (v1)**

| Area | Reports |
|---|---|
| Employees | Headcount (by company, branch, department, nationality, grade), joiners and leavers, employee directory, probation status, contract expiry, demographics |
| Documents | Expiring and expired documents |
| Attendance | Daily attendance, lateness, early departure, absence, attendance summary per employee, out-of-fence punches |
| Overtime | Overtime hours and cost by employee and department, paid vs time-off-in-lieu |
| Leave | Leave balances, leave taken by type, leave liability (balance × daily rate), upcoming leave |
| Payroll | Payroll register, component summary, payroll cost by department, period-to-period variance, social-insurance contributions, payment export |
| Loans | Outstanding loans, repayment schedule, loan history |
| Settlements | Settlements by period, end-of-service provision (accrued liability) |
| Turnover | Turnover and retention rates, exit reasons, average tenure |
| Analytics | Workforce dashboard: headcount trend, Saudi/non-Saudi ratio, attendance rate, overtime trend, leave utilization, payroll cost trend |

**AC:** report totals match the underlying records (reconciliation tests). An export run by a branch-scoped user contains only that branch.
