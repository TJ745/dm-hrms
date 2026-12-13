# Dm HR — Testing Strategy

| | |
|---|---|
| Version | 1.0 (approved 2026-12-08) |
| Date | 2026-12-08 |
| Related | [CALCULATIONS.md](CALCULATIONS.md) §12, [PERMISSIONS.md](PERMISSIONS.md) §8, [ARCHITECTURE.md](ARCHITECTURE.md) |

---

## 1. Principles

1. **Financial calculations are tested against fixed, hand-verified expected results** (the golden cases in CALCULATIONS.md), never against the code's own output.
2. **Every module ships with its isolation and permission tests.** A module isn't done until they pass.
3. **Both success and failure paths** are tested for every rule (master prompt §12).
4. **Real PostgreSQL in integration tests.** RLS, triggers, exclusion constraints and transactions can't be mocked meaningfully.
5. **Tests are independent through tenant isolation:** each test creates its own tenant(s) with factories, so tests never collide and no cleanup is needed between them.

---

## 2. Test layers

| Layer | Tool | Scope | Runs |
|---|---|---|---|
| Unit | Vitest | `business-logic`, `permissions`, `validation`, `workflows` (pure state machine), formatting and i18n helpers | Every commit |
| Property-based | fast-check (with Vitest) (D22) | Calculation invariants (see §3.3) | Every commit |
| Integration | Vitest + real Postgres (a Neon branch) | DAL functions, RLS, triggers and constraints, workflow engine with persistence, jobs | Every PR |
| End-to-end (web) | Playwright | Critical user journeys in **Arabic RTL and English LTR** | Every PR (smoke); nightly (full) |
| Accessibility | @axe-core/playwright (D22) | Core screens, both languages | Nightly |
| Mobile | jest-expo + React Native Testing Library (D22); Maestro or Detox smoke later (Phase 15 decision) | Mobile components, API client | Every PR touching `apps/mobile` |
| Performance | Vitest + real Postgres (Phase 17) | Payroll for 1,000 employees under 60 s (`performance.integration.test.ts`) | Every PR (integration) |
| Load | k6 (D22) (Phase 17): `load/` | Punch bursts and list pages at the D82 target load, p95 < 500 ms | On staging before launch, then monthly |
| Payment gateway | Vitest with a fake Moyasar API (Phase 18): `packages/billing/test/moyasar.test.ts`: webhook secret and mode checks, the payment read back (amount, currency, checkout, status), token saved and verification voided or refunded, charges idempotent by `given_id`, outages rethrown, refunds not repeated | Every commit; then Moyasar's test mode on staging (DEPLOYMENT §15) | |
| Security | Automated suites below; the tenant purge (payroll suite: protected rows go, every tenant table empty, other tenants untouched, the app role can't use the bypass); malware-scan tests (fake clamd unit tests, EICAR through real ClamAV in CI); `pnpm audit`; SECURITY_REVIEW.md; external penetration test before launch (D83) | | |

---

## 3. Calculation tests (`packages/business-logic`)

### 3.1 Golden cases
Every case in CALCULATIONS.md §12 is an executable test with the exact expected decimals:
- `ATT-01..03`, `OT-01`, `LV-01`, `LV-02`, `LV-04`, `LV-05`
- `PAY-01..03`, `SI-01..04`, `LN-01`, `LN-02`
- `EOS-01..08`, `FS-01`

A change to a golden expectation requires an approved change to CALCULATIONS.md in the same PR.

### 3.2 Boundary and failure cases (minimum set)
| Area | Cases |
|---|---|
| Service duration | Exactly 2, 5 and 10 years (resignation tier boundaries); leap years; unpaid leave at 20 and 21 days; rehire with and without service continuity |
| EOS | Every exit type × service band; Art. 80 → 0; changing the rule-set version mid-service (the version on the last working day applies) |
| Proration | Joiner and leaver in February under `THIRTY_DAY` and `CALENDAR_DAYS`; joining and leaving in the same month; salary change mid-month (segments) |
| Payroll | Negative net is blocked; deduction cap exceeded is flagged; zero-salary edge cases; rounding where lines sum ±0.01 |
| Social insurance | Ceiling, floor, cohort boundary on 2024-07-03, rate step dates, non-Saudi, exempt employee, partial-month setting on and off |
| Overtime | Below the minimum block; rest day and holiday; Ramadan schedule; time off in lieu instead of pay |
| Attendance | Night shift across midnight and month end; split shift; duplicate punches; missing check-out (`incomplete`); grace `THRESHOLD` vs `DEDUCTIBLE`; punch on a holiday |
| Leave | Accrual step at 5 years; joiner and leaver proration; carry-forward cap and expiry; negative-balance limit; half days; working vs calendar counting across weekends and holidays; sick-tier transitions across months |
| Loans | Rounding remainder; deferring; early settlement; balance carried into the final settlement |

### 3.3 Property-based invariants
- The sum of payslip lines equals the payslip totals, always.
- The sum of loan installments equals the principal, for any principal and count.
- The leave balance equals the sum of the ledger, after any sequence of operations.
- An EOS award is never negative, and is monotonic in service for a fixed wage and termination type.
- Prorated pay is never above the full month's amount.

---

## 4. Authorization and isolation suites

| Suite | What it proves |
|---|---|
| **Cross-tenant generator** | For **every** DAL operation registered in the DAL registry: called with tenant A's context and a tenant B record ID, it returns `NOT_FOUND` and writes nothing (master prompt §5; MODULES AC-X1). Registering a new DAL operation automatically adds it to this suite |
| **RLS direct SQL** | Connected as `dmhr_app`: with no tenant set → 0 rows from every tenant table; with tenant A set → never a tenant B row; `INSERT` with a mismatched `tenant_id` fails |
| **Permission matrix** | Every DAL operation × every default role × {in scope, out of scope, other tenant} matches the checked-in expectation table (PERMISSIONS §8) |
| **Field-level** | DTOs built without the sensitive groups don't contain the sensitive keys at all |
| **Escalation** | Granting a permission or scope you don't hold is rejected; the last owner can't be removed |
| **Feature gating** | With a feature disabled: its actions and endpoints return `FEATURE_DISABLED`, and limit checks block creation at the limit (MODULES A, AC3 and AC4) |
| **Session** | A deactivated membership or revoked session is rejected on the next request; a suspended tenant gets only billing and export |
| **Support access** | No access without approval; expiry is enforced; sensitive data is excluded by default; every action is audited |

**In place since Phase 5** (`pnpm test:integration`, against a throwaway database with the production roles):
- Cross-tenant generator: `apps/web/test/integration/isolation.integration.test.ts`. Every DAL operation that takes a record ID is listed in `OPERATIONS` there, and a new operation must be added.
- RLS direct SQL and schema guard: `packages/database/test/rls.integration.test.ts`.
- Permission matrix for the Phase 5 operations (members, roles, invitations, workflow, notifications, audit, access history): `permissions.integration.test.ts`. Escalation, including the self and team grant rules (PERMISSIONS §7.1): `escalation.integration.test.ts`. Sessions (deactivation, revocation, suspended tenant, absolute limit): `session.integration.test.ts`.
- Field-level and feature-gating suites start with the first sensitive fields (Phase 8) and with subscriptions (Phase 6). Support access starts in Phase 6.

**Added in Phase 6 (approved 2026-12-08):**
- `apps/web/test/integration/billing.integration.test.ts`:
  - **Feature gating and limits:** a module outside the plan returns `FEATURE_DISABLED` and per-tenant overrides switch it back on; the admin-users limit blocks invite, role assignment, reactivation and invitation acceptance.
  - **Support access:** nothing without the owner's approval; read-only; sensitive data only on opt-in; expiry (with a fake clock) and revocation end it; every page is audited as `support.view`; a decision on another tenant's grant gives `NOT_FOUND`.
  - **Billing:** subscribing through the test checkout and its signed webhook; bad signatures (400) and the wrong provider (404); only billing holders see billing, and only their own tenant's invoices; a cancelled workspace keeps only billing and export for owners.
  - **Export:** only datasets the member may read; tenant isolation; RTL workbook for Arabic; audited.
  - **Platform console:** each platform role is limited to its permissions; creating a tenant ends with the owner joining through the invitation; the last super admin can't be removed.
- `packages/billing/test/lifecycle.integration.test.ts`: trial reminders and suspension (D37); a webhook delivered twice handled once; nothing issued with no employees (D38); renewal and dunning (retries on days 1, 3 and 5, suspension on day 7, recovery); gapless numbering; prorated plan changes with credit notes; a downgrade blocked by limits; monthly → annual; cancel at period end and withdraw; platform suspension not lifted by paying; trial extension; feature overrides; usage snapshots (D39); ZATCA clearance against a fake API (counter order, hash chain, resubmission after an outage, frozen once cleared, rejection and retry).
- Unit: `packages/zatca` (canonical XML, signing, UBL with the hash chain, QR fields, credit notes, CSR), `packages/billing/test/units.test.ts` (secret encryption, test-provider webhook signatures and cards, QR from cleared XML), `apps/worker/test/invoice-html.test.ts` (bilingual invoice layout).

**Added in Phase 7 (approved 2026-12-09):**
- `apps/web/test/integration/organization.integration.test.ts`:
  - **Companies:** every settings area starts from the epoch with a default calendar; CR numbers and prefixes unique within a tenant only; the companies and branches limits on creation and reactivation; employee numbers per company, consecutive and without gaps under concurrency, fixed once issued.
  - **Settings versions:** future versions, fixed history, a same-date future version replaced, an area outside the plan refused (with an injected clock).
  - **Departments:** cycles refused in the DAL and by the database trigger; bottom-up deactivation; positions only with the same company's job titles.
  - **Scoped roles:** a company-scoped admin limited to that company, a department-scoped admin to its subtree; missing, inactive or narrower-than-tenant owner scopes refused.
  - **Calendars:** one default per company; overlapping holidays refused; the reviewed Saudi preset imported once.
  - **QR stations:** the secret is sealed and only a hash of the one-time credential is stored.
  - **Logos (D44):** the storage limit, and the uploaded bytes checked against the declared type (needs RustFS; skipped locally without it).
- `isolation.integration.test.ts`: every Phase 7 read and write called with tenant B's company, branch, department, calendar, holiday, station and file IDs returns `NOT_FOUND`; `permissions.integration.test.ts`: the organization rows (owner and HR admin allowed; the org chart for everyone).
- Unit: `packages/business-logic/test/organization.test.ts` (Umm al-Qura dates against the announced 1446 AH dates, the Saudi holiday preset, employee-number formatting), `apps/worker/test/files-cleanup.test.ts` (abandoned uploads, purge batches, storage failures retried, referenced files kept).

**Added in Phase 8 (approved 2026-12-09):**
- `apps/web/test/integration/employees.integration.test.ts`:
  - **Effective dating (MODULES E AC2):** numbers from the company; a transfer waits for approval, then "where did they work on date X" answers both sides of the date; records contiguous with an exclusive end; one request at a time; a later change, a same-day change and a manager cycle refused; an approved change that hasn't started withdrawn, one in effect not.
  - **Employees limit:** pre-boarding hires count.
  - **Lifecycle through the workflow (D45):** confirmation, then exit, each applied only after approval (an HR admin approves); rehire into a new period.
  - **Sensitive fields (MODULES E AC1):** the HR officer sees identity numbers but not bank accounts; the auditor with sensitive data sees both; one `employee.sensitive_read` audit row per read naming the groups; a manager gets their report's job details only and nobody else; the employee sees their own.
  - **Invitations (D46):** the accepted account is linked to the employee with the Employee role.
  - **Heads and D48:** a department head must work in the company; HR officers can read companies but not edit them.
  - **Import (MODULES E AC3):** a file with bad rows reports every row and saves nothing; a valid file creates every row at once; a file whose data changed since the check creates nothing.
  - **Documents (MODULES F):** bytes that don't match the declared type refused; confidential documents absent for those without the permission; signed links of at most 5 minutes; another employee's documents `NOT_FOUND` for an employee; the employee uploads what HR requested.
- `apps/web/test/integration/reminders.integration.test.ts` (the worker's jobs run as the platform role against tenants built through the DAL):
  - **Document reminders (MODULES F AC2):** two runs at once send each reminder once; only the most urgent due offset is sent, every due offset is recorded; recipients are HR who may see the category (the payroll officer isn't told about identity documents), the employee and the manager; one email per notification; the next offset once on its day; an expired document reported once without a burst.
  - **Probation reminders:** 14 days before the end and on the last day, once each, to HR who manage the lifecycle and the manager.
  - **Contract expiry:** a fixed-term contract's end is mirrored as a confidential document that follows renewals and stops when the contract becomes open-ended.
  - **Status sync:** statuses move to what the dates say; a second run changes nothing.
- `isolation.integration.test.ts`: every Phase 8 read and write (employees, identities, bank accounts, contacts, dependants, contracts, photos, invitations, lifecycle events, heads, the people chart, imports, document categories, documents and versions) called with tenant B's IDs returns `NOT_FOUND` and writes nothing; tenant A's lists don't show tenant B's employees or categories.
- `permissions.integration.test.ts`: the Phase 8 rows (employees, the sensitive groups, lifecycle, invitations, import, heads, the people chart, document categories and the expiry dashboard) and the D48 changes to the Phase 7 rows.
- Unit: `packages/business-logic/test/employees.test.ts` (Saudi ID and Iqama check digits, IBAN, Hijri entry, probation end and status from dates, document expiry status and due reminders), `packages/validation/test/employees.test.ts` (hire defaults, fixed-term end dates, the probation cap, Hijri expiry, exits, D47 file types and size), `packages/notifications/test/render.test.ts` (document and probation reminder emails in both languages, dates formatted as dates).

**Added in Phase 9 (approved 2026-12-09):**
- Unit: `packages/business-logic/test/attendance.test.ts`:
  - **Golden cases:** `ATT-01`, `ATT-02` (counted on the date the shift starts) and `ATT-03`.
  - **MODULES H AC1 and AC2:** a 4-on-4-off rotation from 2026-03-01 on any date; Ramadan's 6-hour seasonal schedule, with overtime counted against it.
  - **Precedence:** a holiday beats the schedule, and an override beats both layers; the Umm al-Qura Ramadan estimate.
  - **Geofence (MODULES G AC2):** 300 m from a 100 m fence with 20 m accuracy is refused; the accuracy allowance is capped.
  - **The §3.2 boundaries:** a night shift across midnight and the month end; split shifts; duplicate punches; a missing check-out before and after the day closes; THRESHOLD against DEDUCTIBLE grace; holiday punches; the minimum overtime block and early check-in; punched breaks; days without a schedule.
  - **Which work date a punch belongs to, and the shape checks for each shift type.**
- Unit: `packages/attendance/test/qr.test.ts`: a token is valid in its own window and the next one only; the window start used for the replay check; another station's or secret's token refused; tampering refused.
- `apps/web/test/integration/attendance.integration.test.ts`:
  - **Punches:** a GPS day (late, worked, short; repeats inside the duplicate window ignored); a check-in outside the fence refused under the preset (MODULES G AC2), or flagged for HR and counted once accepted when the company allows it; web check-in refused until the company turns it on (D49); a kiosk QR accepted once per window, a 2-minute-old or replayed one refused (MODULES G AC3); a night shift's check-out after midnight on the day it started.
  - **HR entries and guards:** manual punches and voids need a reason, employees can't make them, and voided punches stay on record; the database refuses changing or deleting a punch and changing a payroll-locked day.
  - **Workflow (D51):** an approved correction replaces the day's punches and recalculates; only those involved can open the evidence, through a short audited link; overtime candidates, only approved minutes paid, capped at a pre-approved limit.
  - **Schedules (MODULES H AC1 and AC2):** a rotation from its anchor with a seasonal layer and overrides on top; Ramadan days and their overtime; past days keep the shift version that applied then.
  - **Board, close job and kiosk:** who is in, late and not in yet; the close job marks absences once the day is over; a paired kiosk gets its token, and an unknown credential gets nothing; one tenant's attendance stays out of another's reach.
- `isolation.integration.test.ts`: every Phase 9 read and write (shifts, versions, rotations, assignments, overrides, extra branches, punches, voids, reviews, corrections, overtime, recalculation, the grid and the board) called with tenant B's IDs returns `NOT_FOUND` and writes nothing; tenant A's lists don't show tenant B's rows.
- `packages/database/test/rls.integration.test.ts`: the 11 new tables have forced row-level security (65 tenant tables in all).

**Added in Phase 10 (approved 2026-12-10):**
- Unit: `packages/business-logic/test/leave.test.ts`:
  - **Golden cases:** `LV-01` (the step to 30 days mid-month), `LV-02` (a joiner on 16 March) and `LV-04` (carry-forward capped at 10, 2.5 expiring).
  - **Accrual and leave years:** a full year accrues the entitlement; accrual stops on the last day of service; service and calendar leave years, including 29 February hires; up-front grants (prorated for a joiner) and anniversary grants.
  - **Counting a request (MODULES I AC2):** only working days across a weekend and a public holiday; every day for calendar-day types; half first and last days; days outside employment refused.
  - **Sick-pay tiers (CALCULATIONS §6.3):** after 30 full-pay days, the next ones at 75%; tiers crossed inside one request; a new rolling year after twelve months.
  - **Carried days and presets:** only carried days not used first expire; every Saudi preset, with Iddah and emergency leave inactive (D54).
- `apps/web/test/integration/leave.integration.test.ts`:
  - **Presets (D54):** a new company gets every type and the standard annual policy from that day.
  - **Daily job:** `LV-01`, `LV-02` and `LV-04` posted through the job to the exact ledger amounts, and the year closed.
  - **Requests:**
    - MODULES I AC2: a request across a weekend and a holiday deducts only the working days and has one approval step.
    - MODULES O AC1: more than 5 days goes to the manager, then HR.
    - MODULES I AC3: two simultaneous requests can't together take more than the balance.
    - Overlaps, gender and advance rules are refused, and withdrawing releases the held days.
    - D55: leave can be booked ahead against the balance projected to the start date.
  - **Cancelling and changing (D53):** a cancellation the manager approves returns the days; HR cuts started leave short, and the employee can't.
  - **Pay and probation:** sick days paid in full for 30 days, then at 75%. Leave inside probation pushes its end back, and cancelling takes that back.
  - **Time off in lieu (D52):** approved overtime hours credited to compensatory leave.
- `isolation.integration.test.ts`: every Phase 10 read and write called with tenant B's IDs returns `NOT_FOUND` and writes nothing. That covers types, policies, versions, assignments, target and delegate options, requestable types, balances, the ledger, adjustments, requests, withdrawal and the employee's requests. Tenant A's lists and calendar don't show tenant B's rows.
- `packages/database/test/rls.integration.test.ts`:
  - The 9 new tables have forced row-level security (74 tenant tables in all).
  - The ledger can't be updated or deleted, and requests, balances and cancellations can't be deleted.


**Added in Phase 11 (approved 2026-12-11):**
- Unit: `packages/business-logic/test/payroll.test.ts`: `PAY-01`–`PAY-03`, `OT-01`, `SI-01`–`SI-04`, `LN-01`, `LN-02`; the 30-day method, a mid-month raise in segments, leavers and unpaid days outside employment, the cap and negative-net flags, off-cycle runs, the SI floor and exemption, installments adding up to the principal and deferral (MODULES K AC2).
- `apps/web/test/integration/payroll.integration.test.ts`:
  - **PAY-01 end to end:** salary, approved overtime, closed absences and a loan installment through the engine (as the worker's role), the finance approval and the lock; the payslip is published and the employee notified.
  - **AC2:** locked results, payslips, installments and the month's inputs can't be changed through SQL as the web app's role; deletes aren't granted.
  - **AC3:** a reversal run nets the original to zero, returns the installment and unlocks attendance; a new regular run replaces it.
  - **Staleness:** an input or a new salary marks a calculated run stale; attendance closing after the calculation is caught on submit.
  - **Loans:** `LN-01` scheduled from the first open month and deferred in a new version; `LN-02` blocked, or refused without consent.
- `isolation.integration.test.ts`: every Phase 11 read and write called with tenant B's IDs returns `NOT_FOUND` and writes nothing (components, structures, SI rates, salaries, runs, inputs, adjustments, loan types and loans); payroll lists for a foreign company are empty.
- `packages/database/test/rls.integration.test.ts`: the 21 new tables have forced row-level security (95 tenant tables in all).

**Added in Phase 12 (approved 2026-12-11):**
- Unit: `packages/business-logic/test/settlement.test.ts`: `EOS-01`–`EOS-08`, `FS-01`, `LV-05`; service with excluded unpaid leave, the Art. 87 and `other` factors (D64), and notice owed both ways (D63).
- `apps/web/test/integration/settlement.integration.test.ts`:
  - **FS-01 end to end:** the June salary through the payroll engine, the award, 12.5 days encashed and the 3,000 loan balance net 76,989.58; one settlement per employment.
  - **D61:** the regular run leaves out the settled employee; a month a closed run paid isn't paid again. `EOS-03` and `EOS-05` (Art. 87).
  - **Overrides and manual lines:** permission, reason, audit, carried over on recalculation.
  - **D62 and AC2:** only the Finance Approver gets the task; locking queues the statement; a new active rule set and SQL as the web app's role change nothing.
  - **Paid:** the loan is settled with a repayment; a paid settlement can't be reversed. Former employees keep payslips for 90 days, then nothing.
  - **Reversal** of a locked settlement, then a new one; the provision and the liability by the active rules.
- `isolation.integration.test.ts`: every Phase 12 read and write called with tenant B's IDs returns `NOT_FOUND` and writes nothing (settlements, lines, rule sets, the provision); settlement lists, leavers and the liability report leave tenant B out.
- `packages/database/test/rls.integration.test.ts`: the 4 new tables have forced row-level security (99 tenant tables in all).

**Added in Phase 13 (approved 2026-12-12):**
- Unit: `packages/validation/test/engagement.test.ts`: HR request forms and answers, announcement audiences and dates, profile change payloads.
- `apps/web/test/integration/engagement.integration.test.ts`:
  - **Profile changes (D65):** one pending per kind; HR approval applies contact details, emergency contacts and dependants; withdrawal.
  - **HR requests (D66):** presets seeded with the company; answers checked against the type's form; the HR Admin approves; the response file fulfils it and notifies the employee.
  - **Announcements:** audiences within reach; the worker notifies the audience once when due; acknowledgement.
  - **Team view and report (D68):** only the reporting line, even for an HR user; the Excel file.
  - **Bulk approve (D67):** leave, corrections and overtime approved one by one; tasks of other kinds or outside the inbox fail with a reason.
- `isolation.integration.test.ts`: every Phase 13 read and write called with tenant B's IDs returns `NOT_FOUND` and writes nothing (request types, requests, announcements, profile changes); lists leave tenant B out.
- `packages/database/test/rls.integration.test.ts`: the 4 new tables have forced row-level security (103 tenant tables in all).

**Added in Phase 14 (approved 2026-12-12):**
- Unit: `packages/workflows/test/subjects.test.ts` (request types, delegation cover, escalation time), `packages/notifications/test/delivery.test.ts` (message text, preference defaults and the mandatory channel, the Expo sender's batches and errors), and delegation and preference inputs in `packages/validation/test/engagement.test.ts`.
- `apps/web/test/integration/workflow-advanced.integration.test.ts`:
  - **Delegation (MODULES O AC3, D69):** open tasks move, new ones go to the delegate, and the history shows the delegate and the approver; revoking sends new tasks back; self, past and sensitive delegations and non-admins are refused; one starting later is applied by the worker.
  - **Escalation (D70):** one reminder after the SLA, then the task moves to the fallback role, with the notifications and the history; the old assignee can no longer act.
  - **Designer:** flows per company and condition; unknown types and companies refused; a request type keeps one default flow.
  - **Preferences and delivery (MODULES P AC, D71, D72):** defaults and the mandatory channel; a failed email is retried and each destination is sent once; choices turn channels off; push receipts and unregistered devices; nothing for a suspended account.
- `isolation.integration.test.ts`: every Phase 14 read and write called with tenant B's IDs returns `NOT_FOUND` and writes nothing (definitions, delegations); lists leave tenant B out.
- `packages/database/test/rls.integration.test.ts`: the 3 new tenant tables have forced row-level security (106 tenant tables in all).

**Added in Phase 15 (approved 2026-12-12):**
- `apps/mobile/test` (jest-expo with React Native Testing Library, D73; part of `pnpm test`): the API client (headers, paths, error mapping, sign-out on 401, offline and recovery), notification links to screens, the next punch, and shared components (errors in the user's language, the offline banner and disabled buttons).
- `apps/web/test/integration/mobile.integration.test.ts`: the client header, session and route checks; another workspace's slug answers 404; field errors in the web's shape; attachment uploads checked before a link is given; `/me` and the `can` flags; an HR request sent from the phone and approved by HR from theirs; a comment needed to reject; another member's task answers 404; notifications read, preferences and the mandatory security email; push registration, and a phone that changes hands gets only the new user's pushes.
- `packages/auth/test/auth.integration.test.ts`: a sign-in from the app gets a 30-day session; a browser or an unknown app origin gets the 12-hour one (D75).
- Checks for the app: `pnpm --filter @dmhr/mobile typecheck`, `lint`, `doctor` (expo-doctor) and `bundle:check` (Android and iOS bundles).

**Added in Phase 16 (approved 2026-12-13):**
- `packages/reports/test/formulas.test.ts` (part of `pnpm test`): the D77 golden cases RP-01 … RP-07 (CALCULATIONS §13), turnover and retention per group, demographics shares, period variance, the dashboard's 12 months, the catalogue's codes and money columns, and the range rules.
- `apps/web/test/integration/reports.integration.test.ts`: reconciliation (MODULES Q AC): headcount by branch and nationality; the attendance summary against the attendance days; leave taken against approved request days; the payroll register, cost by department and social insurance against the locked run's totals; outstanding loans against due installments; the dashboard's headcount, payroll cost and leave days. A branch-scoped member sees only their branch, and a filter for another branch shows nothing. Without `report.payroll.view` money columns are dropped, payroll reports are refused and the dashboard has no payroll cost. An export request is queued in the outbox, audited and listed only for its owner; built as the member (their access, RLS) the Excel file holds only their branch. `report.export` is needed.
- The RLS schema guard counts 107 tenant tables.

---

## 5. Database integrity tests

- **Schema guard:** every table with `tenant_id` has RLS **enabled and forced**, a `tenant_isolation` policy, `UNIQUE (tenant_id, id)`, and composite foreign keys only (checked by querying `pg_catalog`).
- **Immutability:** `UPDATE`/`DELETE` on locked payroll rows, locked settlement lines, deducted installments, the audit log, the leave ledger and workflow actions fails **when run as `dmhr_app`**, even through raw SQL.
- **Exclusion constraints:** overlapping effective-dated rows are rejected for each table in DATABASE §6.
- **Migrations:** CI applies all migrations to an empty database and checks that there is no drift (`prisma migrate diff`). The guard tests confirm that the custom SQL objects exist.

---

## 6. Workflow engine tests

Sequential, parallel-all and parallel-any steps, conditional step selection, skipped steps, self-approval avoidance, fallback when no approver can be resolved, delegation within dates and outside them, reassignment, escalation after the SLA, cancellation by the requester, request-changes then resubmit, concurrent approvals on the same task (exactly one wins), a definition change that doesn't affect running instances (MODULES O, AC1–AC4).

---

## 7. Concurrency tests

- Two leave requests submitted at the same time that together exceed the balance: exactly one succeeds (MODULES I, AC3).
- Parallel employee creation: employee numbers are unique and have no gaps.
- Two approvers acting on one task: exactly one action is recorded.
- Payroll lock racing an input edit: the edit is rejected once the lock commits.
- Version conflict on aggregate updates returns `CONFLICT`.

---

## 8. End-to-end journeys (Playwright)

Each journey runs in **Arabic (RTL) and English (LTR)**, and at desktop and mobile widths for the self-service pages. Phase 5 covers the first part of journeys 1 and 2 (`apps/web/e2e/flows.spec.ts`): signup with the emailed code, an invitation accepted by a new account in Arabic, and two-step sign-in with an authenticator code. The codes are read from Mailpit. The onboarding wizard joins journey 1 in Phase 7:
1. Signup → email verification → onboarding wizard → first employee.
2. Invite an HR officer scoped to a branch; check what they can see.
3. Employee lifecycle: hire → promotion → transfer → resignation → final settlement → rehire.
4. Leave: policy setup → employee request → two-step approval → balance and calendar update.
5. Attendance: web punch (if enabled) → correction request → approval → recalculation.
6. Payroll: inputs → calculate → review → approve → lock → payslip visible to the employee → reversal.
7. Loan: request → approve → disburse → deductions over the following runs.
8. Documents: upload → expiry reminder (with a fake clock) → signed URL expires.
9. Platform: suspend a tenant → access blocked → reactivate.

Phase 6 adds `apps/web/e2e/billing.spec.ts`: an owner subscribes through the test checkout and sees the plan active; a non-staff user gets 404 at `/platform`; a staff member must turn on two-step sign-in first, then opens the dashboard, a tenant and the plans, with axe checks. Suspending and reactivating (journey 9) is covered at the integration level until Phase 7's onboarding gives the e2e a tenant with employees.

Phase 7 extends `apps/web/e2e/flows.spec.ts`: after signup the owner lands in the setup wizard, creates the company, adds a branch, skips a step and finds the checklist on the home page; then the organization pages (companies, each company tab, a calendar with the Saudi holiday estimate, the org chart) are opened in English and Arabic with axe checks. `billing.spec.ts` expects the wizard after signup. Journey 9 stays at the integration level until employees exist (Phase 8).

Phase 8 adds to `flows.spec.ts`: the owner adds a department, hires an employee through the form, opens each tab of the record, uploads a PDF to their documents (checked by its bytes), and opens the expiry dashboard and the import page; then the list, the record and the dashboard in Arabic. Axe checks on every page and dialog.

Phase 9 adds to `flows.spec.ts`: the owner creates a day shift, assigns it from the employee's schedule tab, adds a missed check-in by hand with its reason, and opens the attendance board, the review queue, overtime, the schedule grid and rotations; then the grid, the board and the employee's days in Arabic. Axe checks on every page and dialog. Web check-in and the kiosk QR are covered by the integration suite: the owner has no employee record to punch with, and the browser's location isn't available in CI.

Phase 10 changes and adds to `flows.spec.ts`:
- The signup flow now passes the wizard's new leave step.
- **Owner, in English:**
  - adds two days to the employee's annual leave and finds them in the history;
  - asks for leave on her behalf and is told there is no one to approve it (the owner is the only possible approver);
  - invites her to self-service.
- **The employee:** creates her account and asks for a day of leave, seeing the projected balance.
- **The owner again:**
  - approves the request from Approvals;
  - opens the leave list, the calendar, the types, the policies and a policy.
- **The employee again:** asks to cancel the approved leave.
- **Arabic:** the leave list, the calendar and the types.
- Axe checks on every page and dialog.
- The Arabic checks in the attendance and leave tests switch the owner's language cookie instead of signing in again: the owner's address would otherwise go past the sign-in limit (10 in 15 minutes) before the two-step test.

Visual snapshots of key screens in RTL and LTR catch layout-direction regressions.


Phase 11 adds to the leave test in `flows.spec.ts` (it reuses the owner's session, for the sign-in limit):
- **Owner, in English:** sets the employee's salary on the standard structure, creates this month's run, has the worker calculate it and finds her in the register; submitting is refused because the owner is the only possible approver.
- **Arabic:** the runs list and the components.
- Axe checks on every page.

---

## 9. CI pipeline gates

```
lint (eslint incl. boundary + RTL rules) → typecheck (strict) → unit + property →
create Neon CI branch → migrate (owner role) → integration + isolation + RLS + integrity +
performance + malware scan (pnpm test:integration: throwaway database, drift check; ClamAV
service) → build (web, worker, realtime) →
worker + Mailpit → e2e (Playwright, axe) → delete CI branch
```
- **Any failure blocks the merge.** Isolation, RLS, permission-matrix and golden-case tests can't be skipped or quarantined.
- The full E2E, accessibility and visual suites run nightly against staging.
- i18n check: a key missing in `ar` or `en` fails the build.

---

## 10. Coverage targets

| Package | Target |
|---|---|
| `business-logic` | ≥ 95% lines, 100% of golden cases |
| `permissions`, `workflows` | ≥ 90% lines |
| DAL (web, worker) | Every exported operation covered by the isolation and permission suites; ≥ 80% lines |
| UI components | Behaviour tests for complex components (data tables, forms); no blanket target |

Coverage is a floor, not a goal. Tests that meaningfully assert behaviour are what count.

---

## 11. Test data

- **Factories** (`packages/database/test/factories`) build valid aggregates: tenant with company, employee with employment record and salary, payroll period, and so on. They default to Saudi presets.
- **A fake clock** is injected into the DAL and jobs (`ctx.now()`), so accrual, expiry and SLA tests are deterministic.
- **No production data** ever goes into test environments. Demo and staging data are synthetic.

---

## 12. Coverage of the master prompt's §12 list

| Required area | Where it is tested |
|---|---|
| Authentication | §4 Session, §8 journey 1, BetterAuth integration tests (Phase 5) |
| Tenant isolation | §4 cross-tenant generator, RLS direct SQL; §5 schema guard |
| Role permissions | §4 permission matrix, field-level, escalation |
| Employee lifecycle | §8 journey 3; integration tests for each lifecycle event |
| Attendance calculations | §3.1 ATT-*, §3.2 attendance boundaries |
| Shift calculations | §3.2 (night, split, rotation, Ramadan) |
| Leave accrual and balances | §3.1 LV-*, §3.2 leave, §3.3, §7 |
| Payroll calculations | §3.1 PAY-*, SI-*, §3.2 payroll, §3.3 |
| Overtime | §3.1 OT-01, §3.2 overtime |
| Deductions | PAY-01/03, deduction cap, absence and sick deductions |
| Loans and repayments | §3.1 LN-*, §3.2 loans, §8 journey 7 |
| End-of-service | §3.1 EOS-*, FS-01, §3.2 |
| Approval workflows | §6 |
| Subscription feature restrictions | §4 feature gating |
| Non-functional targets (PRD §12) | Payroll time: `performance.integration.test.ts`; page and API latency: `load/` (k6, D82); security: SECURITY_REVIEW.md |
