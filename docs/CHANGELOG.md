# Changelog

All notable changes to Dm HR are recorded here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- 2026-12-12 — Phase 13: employee and manager portals (approved):
  - **Employee home.** My requests, attendance today, leave balances, the latest payslip, expiring documents and announcements on the home page.
  - **Profile changes (D65).** Employees ask to change their contact details, emergency contacts or dependants; HR approves and the change is applied. One pending change of each kind.
  - **HR requests (D66).** Salary certificate, experience letter and general request for every company; HR can add types with their own form. Requests go to HR, who can answer with a file; the employee is notified and downloads it.
  - **Announcements.** To the whole company or to companies, branches, departments or roles, from a publish time, with an optional expiry and acknowledgement. The audience is notified when it is published; HR sees who acknowledged.
  - **Team (Module N).** The manager's team today (attendance, leave, upcoming leave, probation endings, expiring documents), for the reporting line only, and a team report for a date range with Excel (D68).
  - **Bulk approve (D67)** for leave, attendance corrections and overtime in the approvals inbox.
  - **Tests.** Validation unit tests; an engagement integration suite (D65–D68, the announcement worker); Phase 13 rows in the isolation and RLS suites; e2e sends an HR request and visits the new pages in English and Arabic, with axe.
  - **Fixes to earlier phases.** The isolation suite's leave request covered two days that could both fall on the weekend (it failed when run on 2026-12-12); it now covers a week.
- 2026-12-11 — Phase 12: final settlement (approved):
  - **Rules.** Every company gets the Saudi Labor Law end-of-service rule set (half a month a year for 5 years, then a month; resignation factors; Art. 80; 20 days of unpaid leave a year before service is reduced; notice 30/60 days). Copy it to change it, with dated versions, and choose the active set.
  - **Settlements.** Employees who are leaving are listed. A settlement calculates the unpaid salary through payroll (D61), the end-of-service award, leave encashment, notice compensation (D63) and loan balances, with how each was calculated. Lines can be overridden with a reason; manual earnings and deductions can be added. The Art. 87 exception is a flag with a reason (D64).
  - **Approval and statement (D62).** Submitted to the Finance Approver; then locked, which creates the bilingual statement PDF. Locked statements can't change, even when the rules change or in the database. Marked paid (settling the loans) or, if not paid, reversed and calculated again.
  - **Payroll.** Months paid by a settlement are left out of regular runs.
  - **Former employees** see their payslips and settlement statement for 90 days after the exit date (company setting), then lose access.
  - **Reports.** The award if the employee left today on the Pay tab, and the accrued end-of-service liability by company and department.
  - **Tests.** Golden cases EOS-01 to EOS-08 and FS-01. A settlement integration suite (FS-01 end to end, D61, D62, immutability, payment, reversal, former employees, the provision). Phase 12 rows in the isolation and RLS suites. e2e visits the settlement pages in English and Arabic, with axe.
  - **Fixes to earlier phases.** The worker no longer stops when a database connection drops while it holds it (an unhandled pg error event). The payroll run page never showed a finished calculation when the page took longer to render than its 3-second refresh (each refresh replaced the previous one before it arrived); refreshes now wait for each other. The run page was also missing the "Employees" total label. The e2e shift-grid checks use next week, so they don't depend on today being a working day.
- 2026-12-11 — Phase 11: payroll, loans and advances (approved):
  - **Setup.** Every company gets preset pay components (basic, housing, transport, other allowances, bonus, commission and deductions), the standard structure (housing 25% and transport 10% of basic) and the Saudi social-insurance scheme with its rates, floor and ceiling. Components say which wage bases they count toward. HR can add components and structures, and dated SI limits and rates.
  - **Salaries (D58).** Dated salaries with a reason on the employee's new Pay tab, from a structure or line by line, set by those who manage salaries and audited. SI registration date and exemption per employee.
  - **Inputs.** One-time amounts per employee and month, entered or imported from Excel (checked first, then saved all at once).
  - **Runs (D57).** A pre-run checklist. Calculation in the background with progress. The register with flags (negative net, deductions above the cap, no salary, no bank account), each employee's lines with how they were calculated, totals by component and for social insurance, and the previous month for comparison (D60). Flagged results are corrected or accepted with a reason. The payroll officer submits; the Finance Approver approves; a `payroll.run.lock` holder locks. Locked results can't change, even in the database. Runs are marked paid, reversed by a reversal run, and replaced. Off-cycle runs pay only their own inputs. Runs go stale when their inputs change.
  - **Payslips.** Created on lock and published on lock or on paid (company setting). Bilingual PDFs stored privately. Employees see theirs under My payslips and are notified.
  - **Payment file.** Net pay with bank details as CSV, for those allowed to see bank accounts; audited.
  - **Adjustments.** Corrections to a locked month, approved by finance and paid in an open month.
  - **Loans and advances (D59).** Loan types with limits (amount, salary multiple, installments, service, open loans) and a cap policy. Employees request; the manager and then finance approve. Above the recovery cap the request is blocked or needs signed consent. Paying out creates the schedule; installments are deducted by payroll. Deferring or settling early goes through approval. My loans for self-service.
  - **Tests.** Golden cases PAY-01 to PAY-03, OT-01, SI-01 to SI-04, LN-01 and LN-02. A payroll integration suite: PAY-01 end to end, immutability (AC2), reversal (AC3), staleness, the loan schedule and deferral, the cap. Phase 11 rows in the isolation and RLS suites. e2e for the salary, a run calculated by the worker and the payroll pages in Arabic, with axe.
- 2026-12-10 — Phase 10: leave management (approved):
  - **Leave types (D54).** Every company gets the Saudi presets: annual, sick (pay tiers), marriage, bereavement, paternity (3 days), maternity, Hajj, exam, unpaid, compensatory, Iddah (inactive) and emergency (inactive). Per type:
    - days or hours, working or calendar days;
    - eligibility (gender, months of service, once per employment);
    - limits per request and per year;
    - whether an attachment is required, whether it can be booked for future dates, and a pay percentage or tiers.

    HR can add more types.
  - **Policies.** Entitlement steps by years of service. Accrual monthly, up front or on the anniversary, with proration for joiners. Carry-forward cap, expiry of carried days, and encashment of the rest. Dated versions. Assigned to a branch, grade, category or employee, with a priority.
  - **Balances.** An append-only ledger and a balance per employee, type and leave year. Every posting is idempotent and every change locks the balance, so simultaneous requests can't overdraw it. Manual adjustments with a note, and an Excel opening-balance import that posts all or nothing. A nightly job posts accrual, closes leave years, expires carried days and fixes drift.
  - **Requests (D55).**
    - Checked against the balance projected to the first day, and against eligibility, limits, overlaps and locked payroll days.
    - Working days are counted with the attendance planner.
    - Half days, one attachment, a delegate and a contact.
    - Approved by the manager, then HR for more than 5 days. Approved days show on the attendance record as leave.
    - Sick-pay percentages are fixed on approval.
    - Leave during probation extends it.
  - **Cancelling (D53).** A pending request is withdrawn at once. Approved leave that hasn't started is cancelled with the manager's approval. HR cuts leave short, or cancels it, once it has started, with a reason. The days not taken come back.
  - **Time off in lieu (D52).** Overtime can be taken as compensatory leave hours instead of pay: the employee chooses, or HR when HR submits it.
  - **Pages.** Requests with a status filter, a team calendar with filters, types, policies with their versions and assignments, and the opening import. Each employee's record has a leave tab with balances, history and requests. My leave for self-service. The setup wizard gains a leave step.
  - **Fixed.** The Arabic label of the notifications link spelled out one or two unread notifications in words while the badge showed the digit, so screen readers didn't announce what was on screen. It now always includes the number.
  - **Tests.** Golden cases LV-01, LV-02 and LV-04, the MODULES I acceptance criteria and the balance concurrency test; a leave integration suite; Phase 10 rows in the isolation and RLS suites; e2e for adjusting, requesting, approving and cancelling leave in English and Arabic, with axe.
- 2026-12-09 — Phase 9: attendance and shift management (approved):
  - **Shifts.** Fixed, night and split shifts with paid and unpaid, fixed and floating breaks, grace periods, a minimum overtime block and the early check-in rule; dated versions, so past days keep the rules that applied then. Rotation patterns of up to 62 days.
  - **Schedules.** A fixed shift, a weekly template or a rotation from an anchor date, for chosen employees or a whole branch or department. A seasonal layer (with a Ramadan estimate from the Umm al-Qura calendar) on top of the base, and one-day overrides on top of both. A week or month grid with filters. Extra branches where an employee may punch.
  - **Punches.** GPS check-in against branch geofences, with an accuracy allowance, out-of-fence and mock-location rules, and an HR review queue for flagged punches. Rotating, signed kiosk QR codes with replay protection; a kiosk display page for paired devices (D49). Web check-in with the browser's location, off until the company turns it on (D49). The server's clock decides; repeats inside the duplicate window are ignored.
  - **Calculated days.** Worked, late, early-departure, short and overtime minutes per day; night shifts count on the date they start. Statuses: present, partial, incomplete, absent, rest day and holiday. Recalculated on every change, and closed by an hourly job so absences and missing check-outs count. Payroll-locked days are frozen.
  - **HR tools.** An attendance board for any date (who is in, late, not in yet, absent) with filters; manual punches and voids with reasons, kept on record; recalculation of a range.
  - **Corrections and overtime (D50, D51).** Employees request corrections with optional evidence, and overtime for themselves; HR can request overtime for an employee. Both go to the manager, then HR. Approved corrections replace the day's punches. Only approved overtime minutes count, up to any limit set when it was requested; overtime is paid for now.
  - **Self-service.** My attendance (punch card, month of days, corrections, overtime) and my schedule. The employee record gains attendance and schedule tabs.
  - **Tests.** Golden cases ATT-01 to ATT-03, the MODULES G and H acceptance criteria, attendance boundaries and QR unit tests; an attendance integration suite; Phase 9 rows in the isolation suite; e2e for shifts, schedules, punching and the board in Arabic and English with axe.
- 2026-12-09 — Phase 8: employee and document management (approved):
  - **Employee records.** Bilingual names, personal and contact details, photo, national address; numbers from the company's numbering. Identity documents (national ID and Iqama with check digits, passport, border number, visa) with Gregorian or Hijri expiry, and effective-dated bank accounts with IBAN checks, shown only to those allowed and audited on every read. Emergency contacts and dependants.
  - **Employment and lifecycle (D45).** Effective-dated employment records, so any date has one answer for where someone worked. Hire and rehire apply directly; confirmation, probation extension, promotion, transfer, resignation and termination go through the approval workflow and apply on approval. Exits record the notice date, last working day, exit date, type and reason. Contracts with renewal history. Status follows the dates, with a daily status job.
  - **Excel import.** A bilingual template; checking reports every error by row and column; creating is all or nothing.
  - **Documents (D47).** Categories with Saudi presets, sensitivity and reminder offsets; PDF, JPG and PNG up to 20 MB checked by content; versions; 5-minute signed links; deletion with a reason; HR can ask an employee for a document. An expiry dashboard. Identity numbers and fixed-term contracts appear there as documents.
  - **Reminders.** Daily document expiry reminders, exactly once per offset; probation reminders 14 days ahead and on the last day; in the app and by email.
  - **Employee accounts (D46).** HR invites an employee from their record; the account is linked with the Employee role. Employees see their own profile and documents and upload what HR asked for.
  - **Organization.** Branch managers, department heads and team leads; the people org chart for any date, with branch and department filters and search (D41). Read-only organization pages for the HR officer, payroll officer, finance approver and auditor (D48).
  - **Tests.** Employees, reminders and status integration suites; Phase 8 rows in the isolation and permission suites; identity, IBAN, Hijri, probation and reminder unit tests; e2e for hiring and documents in Arabic and English with axe.
- 2026-12-09 — Phase 7: company and organization management (approved):
  - **Companies.** Profile with commercial registration, VAT number and national address; time zone, fiscal year and working days; employee number format (prefix, digits, next number), fixed once numbers are given out. Private PNG or JPG logo up to 2 MB (D44). Company limit enforced; deactivate and reactivate.
  - **Company settings.** Effective-dated versions for general, payroll, attendance and leave settings, with Saudi presets marked "to be confirmed". Future versions can be scheduled and deleted before they start.
  - **Branches.** Time zone and work calendar per branch, branch limit, geofences (coordinates and radius) and QR kiosks with one-time device pairing. The kiosk screen and punching come in Phase 9.
  - **Structure and jobs.** Nested departments with cycle-safe moves, teams, job titles, employee categories, grades with optional salary bands, and positions. Read-only org chart for every member.
  - **Calendars.** Work calendars with a default per company, holidays, and a yearly Saudi public-holiday estimate (Umm al-Qura) that HR reviews before saving (D43).
  - **Scoped roles.** Roles can be assigned for a whole workspace or for one company, branch or department (with its sub-departments), from the member page and the invitation.
  - **Onboarding.** A setup wizard (company, branches, departments, holidays, admins). Owners land in it until a company exists; the rest is skippable and resumable from a checklist on the home page (D42).
  - **Services.** Daily files cleanup in the worker (abandoned uploads, purge of deleted files). Storage counts toward the plan's storage limit. RustFS in CI.
  - **Tests.** Organization integration suite (limits, uniqueness, employee numbers, settings versions, scopes, departments, calendars, QR stations, logos), Phase 7 rows in the isolation and permission suites, worker cleanup unit tests, and e2e for the wizard and the organization pages in Arabic and English with axe.
- 2026-12-08 — Phase 6: SaaS administration and subscriptions (approved):
  - **Plans and entitlements.** Versioned plans with monthly and annual prices per active employee, features and limits; per-tenant overrides. Modules outside the plan are refused on the server (`FEATURE_DISABLED`), and the admin-users limit is enforced on invite, assign, accept and reactivate.
  - **Billing.** Trial with reminders 3 and 1 days before the end, then suspension (D37). Subscribe, change plan with prorated credit notes and charges, monthly ↔ annual, cancel at period end, pay now, update card. Dunning: retries after 1, 3 and 5 days, suspension after 7. Hourly billing run and daily usage snapshots in the worker.
  - **Payments.** A payment-provider interface with a test provider: hosted test checkout, signed idempotent webhooks (D34).
  - **Invoices with VAT and ZATCA.** Gapless tax invoices and credit notes at 15% VAT, immutable once issued; our own ZATCA integration (UBL 2.1, signing, QR, onboarding, clearance with retries and a hash chain; D35). Bilingual PDFs after clearance, and the cleared XML for download.
  - **Support access.** Platform staff request; the account owner approves for 1–72 hours, read-only, with sensitive data only on opt-in; every page viewed is audited; owners can revoke.
  - **Platform console** (`/platform`, staff with two-step sign-in): dashboard, tenants (search, detail, create, suspend, reactivate, cancel, extend trial, overrides, support requests), plans and versions, invoices with ZATCA status and retry, seller and maintenance settings, ZATCA onboarding, staff, activity log. `pnpm db:grant-admin` for the first super admin.
  - **Tenant pages.** Billing, support access, data export (Excel: members and roles, invoices, audit log), banners for overdue payment, maintenance, support sessions and cancelled workspaces.
  - **Tests.** Billing lifecycle, feature restriction, limits, support access, export, console permissions and isolation suites; e2e for subscribing through the test checkout and the console.
- 2026-12-08 — Phase 5: authentication, tenancy and permissions:
  - **Sign-in.** Email and password with Argon2id (m = 64 MiB, t = 3). Signup with a 6-digit emailed code, which creates a trialing workspace and its account owner (D31–D33). Password reset by emailed code. Two-step verification with an authenticator app, an emailed code or backup codes. Session list and revocation, password change, sign-in history, new-device notices.
  - **Tenancy.** Workspace routing (`/{slug}`), workspace selection and creation, tenant context resolved on every request, suspended-tenant and suspended-member handling, RLS on every tenant table.
  - **Access control.** Roles from templates, a role editor with sensitive-permission opt-in, scoped role assignments, invitations by email (7 days), member suspension, the no-escalation rule with its self and team clarifications.
  - **Workflow and notifications.** The core approval engine (sequential and parallel steps, delegation, reassignment, cancel, request changes and resubmit, idempotent decisions), the approvals inbox, in-app notifications with live updates.
  - **Audit and limits.** Same-transaction audit log with a viewer, tenant access history, Postgres-backed rate limits for every auth action.
  - **Services.** The outbox relay and email and realtime handlers in the worker. The realtime server with signed 60-second tickets and Postgres `LISTEN`.
  - **Tests.** `pnpm test:integration` (throwaway database: isolation, RLS, permissions, escalation, sessions, workflow, auth, outbox, realtime) and e2e flows for signup, invitation and two-step sign-in in Arabic and English, with axe.
- 2026-12-08 — Phase 4 project setup. All eight technical spikes passed:
  - **Workspace.** pnpm and Turborepo monorepo, with the scaffold moved to `apps/web`. Shared TypeScript and ESLint configs, including the env, DAL-boundary and logical-CSS rules. Prettier.
  - **Database.** Prisma 7 with the foundation migration, `withTenant`, and a Neon role bootstrap script.
  - **Web app.** Arabic-first i18n with RTL; the design tokens in `packages/ui`; a health endpoint.
  - **Services.** The worker (pg-boss, PDF rendering), a realtime skeleton, storage and email adapters, and an Expo skeleton.
  - **Tests.** Vitest unit and integration suites, and a Playwright and axe smoke suite.
  - **Delivery.** Dockerfiles for web, worker and realtime; a GitHub Actions CI workflow; Docker Compose for local services; `SETUP.md`.
  - **Spikes.** Results in ARCHITECTURE §18.1–18.2.
- 2026-12-08 — Phase 3 draft: `DESIGN_SYSTEM.md` (tokens, typography, components, RTL rules, states, accessibility) and the design canvas with key screens in English and Arabic. Proposes D23–D25.
- 2026-12-08 — Phase 2 documentation drafts: `ARCHITECTURE.md`, `DATABASE.md`, `PERMISSIONS.md`, `API_AND_SERVER_ACTIONS.md`, `TESTING.md`, ADRs 0001–0012.
- 2026-12-08 — Phase 1 documentation drafts: `PRD.md`, `MODULES.md`, `CALCULATIONS.md`, `DEVELOPMENT_ROADMAP.md`, `CHANGELOG.md`.

### Decided
- 2026-12-12 — Phase 13 approved: Modules M and N with the employee home, profile changes, HR requests, announcements, the team view and report, and bulk approve; the engagement, isolation and RLS suites and the e2e flows (with the HR request steps) pass. The 8 implementation decisions in ARCHITECTURE §27 approved.
- 2026-12-12 — Phase 13 decisions: D65 (profile changes for contact details, emergency contacts and dependants, approved by HR), D66 (HR requests go to HR only; three presets, custom types), D67 (bulk approve only, for leave, attendance corrections and overtime) and D68 (team report on screen and as Excel). The 8 implementation decisions in ARCHITECTURE §27 were proposed with the build.
- 2026-12-11 — Phase 12 approved: Module L with the statement PDF, the provision and the liability report; the EOS-* and FS-* golden cases, the settlement, isolation and RLS suites and the e2e flows (with the payroll and settlement steps) pass. The 12 implementation decisions in ARCHITECTURE §26 approved.
- 2026-12-11 — Phase 12 decisions: D61 (the settlement pays the final salary; regular runs leave those months out), D62 (the Finance Approver approves, never the submitter), D63 (notice compensation for unserved days at the full monthly wage ÷ 30, either way) and D64 (`other` exits get the full award; the Art. 87 exception is a flag with a reason). The 12 implementation decisions in ARCHITECTURE §26 were proposed with the build.
- 2026-12-11 — Phase 11 approved: Modules J and K with payslip PDFs and the payment file; the PAY-*, OT-*, SI-* and LN-* golden cases, the immutability (AC2) and reversal (AC3) tests and the payroll, isolation and RLS suites pass. The end-to-end payroll steps were added but couldn't run on the day (database timeouts). The 13 implementation decisions in ARCHITECTURE §25 approved.
- 2026-12-10 — Phase 11 decisions: D57 (the payroll officer submits, the Finance Approver approves, a `payroll.run.lock` holder locks), D58 (salary changes set directly with a reason and audited; open runs go stale), D59 (loans approved by the manager, then finance; installments above the cap blocked or allowed with consent, per loan type) and D60 (per-run reports now; cross-period reports in Phase 16). The 13 implementation decisions in ARCHITECTURE §25 were proposed with the build.
- 2026-12-10 — D56: the duplicate-punch window preset is 2 minutes, as already built; MODULES G corrected from 1 minute.
- 2026-12-10 — Phase 10 approved: Module I with opening balances and time off in lieu (D52); the LV-* golden cases, the leave acceptance criteria, the balance concurrency test, the leave, isolation and RLS suites and the end-to-end flows pass. The 14 implementation decisions in ARCHITECTURE §24 approved.
- 2026-12-10 — Phase 10 decisions: D52 (overtime as pay or time off, chosen by the employee or by HR when HR submits), D53 (withdraw pending requests; cancel approved leave through the manager; HR changes leave that has started), D54 (every Saudi preset per company, Iddah inactive, paternity 3 days) and D55 (requests checked against the balance projected to the start date). The 14 implementation decisions in ARCHITECTURE §24 were proposed with the build.
- 2026-12-09 — Phase 9 approved: Modules G and H, the kiosk QR and geofences; the ATT-* golden cases, the shift acceptance criteria, the attendance, isolation and RLS suites and the end-to-end flows pass. The 13 implementation decisions in ARCHITECTURE §23 approved.
- 2026-12-09 — Phase 9 decisions: D49 (web check-in as a company setting, off by default, and a kiosk QR display; scanning comes with the mobile app), D50 (overtime is paid now; time off in lieu comes with leave in Phase 10) and D51 (corrections and overtime approved by the manager, then HR).
- 2026-12-09 — Phase 8 approved: Modules E and F, the Excel import and expiry reminders; the employee, reminder, isolation and permission suites and the end-to-end flows pass. The 18 implementation decisions in ARCHITECTURE §22 approved.
- 2026-12-09 — Phase 8 decisions: D45 (the lifecycle except salary, approved through the workflow), D46 (employee accounts linked from the record), D47 (PDF, JPG and PNG documents up to 20 MB) and D48 (read-only organization pages).
- 2026-12-09 — Phase 7 approved: Modules B and C and the onboarding wizard; the organization, isolation and permission suites pass. The 17 implementation decisions in ARCHITECTURE §21 approved.
- 2026-12-08 — Phase 7 decisions: D41 (all of Modules B and C now; people-dependent parts in Phase 8), D42 (company step required, the rest skippable), D43 (estimated Saudi holidays confirmed by HR) and D44 (PNG and JPG logos only).
- 2026-12-08 — Phase 5 approved: authentication, tenancy, permissions, the core workflow engine and in-app notifications; the isolation and permission suites pass. D31 (email-only login), D32 (one-time codes by email), D33 (partial self-service signup) and the implementation decisions in ARCHITECTURE §19 approved.
- 2026-12-08 — Phase 4 approved: monorepo, infrastructure, CI workflow and test harness; all eight spikes passed (ARCHITECTURE §18.1).
- 2026-12-08 — Phase 4 decisions: D26, D27 and D29 approved from the setup answers; D28 (RustFS and Mailpit for local services) and D30 (tooling pins and additions) approved.
- 2026-12-08 — Phase 0 decisions D1–D17 approved (see the decision log in [PRD.md §15](PRD.md#15-decision-log)). Target market: Saudi Arabia only.
- 2026-12-08 — Phase 1 approved: PRD, MODULES and CALCULATIONS at v1.0. Open questions Q1–Q12 resolved with their defaults (D18). Flexible core-hours shifts excluded from v1.
- 2026-12-08 — Phase 3 approved: `DESIGN_SYSTEM.md` at v1.0 and the design canvas. D23 (IBM Plex fonts), D24 (teal and slate, light theme only in v1), D25 (Hijri entry on identity and document expiry dates).
- 2026-12-08 — Phase 2 approved: architecture, database, permissions, API and testing docs at v1.0; ADRs 0001–0012 accepted. D19 (Frankfurt region with PDPL safeguards), D20 (SMS provider), D21 (employee number unique per tenant), D22 (extra test tooling).

### Changed
- 2026-12-08 — The scaffold README is replaced with a project overview that points to `SETUP.md`. The scaffold's sample SVGs are removed from `apps/web/public`.
- 2026-12-08 — Default git branch renamed from `master` to `main` (D1).

### Fixed
- 2026-12-08 — Small primary buttons showed dark text on teal (WCAG AA contrast failure). Class merging treated the design system's font sizes (`text-table` and the other `--text-*` sizes) as text colours and dropped the button's white text. `@dmhr/ui/lib/utils` now registers them as font sizes, and the UI components import `cn` from there. Found by the axe checks on the Phase 6 billing page.
- 2026-12-08 — End-to-end runs now give the server its own address as `APP_URL`, so links it builds (the test checkout) come back to the server under test.
- 2026-12-09 — Uploads from the browser (company logos since Phase 7; documents, photos and the employee import in Phase 8) were blocked by the Content-Security-Policy, whose `connect-src` didn't list the storage host the signed URL points to. `proxy.ts` now adds it: the endpoint with path-style addressing, otherwise the bucket's own host. Found by the Phase 8 end-to-end flow, the first to upload through a browser.
- 2026-12-09 — `pnpm dev` stopped the web app with "Invalid server environment": `@next/env` caches the first load (apps/web, which has no `.env`), so `next.config.ts` never read the root `.env`. It now reloads from the repo root. Builds and the end-to-end server were unaffected (they load the file themselves).
- 2026-12-09 — End-to-end flows: the test client address (`X-Forwarded-For`) now goes only to the app, not to storage, where the bucket's CORS rule refuses the extra header. The wrong-code step of the two-step sign-in test waits for the refusal itself, not for any alert, since Next's route announcer is one too.
