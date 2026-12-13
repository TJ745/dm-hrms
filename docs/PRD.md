# Dm HR — Product Requirements Document (PRD)

| | |
|---|---|
| Product | Dm HR: a multi-tenant HRMS SaaS |
| Document version | 1.0 |
| Date | 2026-12-08 |
| Status | **Approved — Phase 1 (2026-12-08)** |
| Owner | Product owner (approves all changes) |
| Companion documents | [MODULES.md](MODULES.md) (detailed module requirements), [CALCULATIONS.md](CALCULATIONS.md) (calculation rules and worked examples), [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) |

This document covers the requirements in the master project prompt and the decisions approved on 2026-12-08 (see §15). The open questions (§14) were resolved on 2026-12-08 by approving their proposed defaults. Some of those defaults hand a choice to a later phase, marked **(deferred: Phase N)**.

---

## 1. Overview

### 1.1 Vision
Dm HR is a commercial HRMS sold as a subscription. Companies of any size use it to run their HR operations, from organization setup through attendance, leave, payroll and final settlement. It works on the web and on mobile, in Arabic and English.

### 1.2 Product type
Subscription-based, multi-tenant SaaS. One platform serves many independent customer organizations (tenants), and each tenant's data is strictly isolated.

### 1.3 Goals
1. Accurate, configurable payroll and financial calculations that can be audited.
2. Secure tenant isolation, enforced on the server and in the database.
3. A premium bilingual (Arabic/English, RTL/LTR) user experience.
4. Reliable approval workflows shared by every request type.
5. Self-service for employees and managers on web and mobile.
6. An architecture ready for later modules and for horizontal scaling.

### 1.4 Target market
**Saudi Arabia only** (decision D3). Defaults follow Saudi practice: SAR, Friday–Saturday weekend, Hijri dates shown alongside Gregorian, Arabic as the default language, and Saudi Labor Law calculation presets. Calculation rules stay configurable, and every amount carries a currency code, so expanding to other markets later won't need a data migration.

### 1.5 Customer segments
- Small businesses (roughly 5–50 employees): fast self-service setup, sensible defaults.
- Medium companies (50–500): several branches, custom roles, multi-level approvals.
- Large organizations (500+): several legal entities, complex shifts, scoped administration, high payroll volumes.
- Groups: one customer account (tenant) that owns several companies (legal entities).

### 1.6 Non-goals for this release
- **No government compliance module or integrations:** no Qiwa, GOSI, Mudad, WPS, Nitaqat or other government APIs. (A configurable social-insurance *calculation* is in scope; see §5 J and decision D17.)
- No future modules: recruitment/ATS, performance, training, expenses, assets, business travel, helpdesk, advanced analytics, document signing, external integrations. The architecture leaves room for them, but none of them is built.
- No income tax engine (Saudi Arabia has no personal income tax).

---

## 2. Personas and default roles

Roles are permission sets. The roles below are **default templates** that a tenant can copy and customize (module D). Custom roles are fully supported.

### 2.1 Platform level (Dm HR staff)
| Persona | Responsibilities |
|---|---|
| **Super Administrator** | Manages tenants, plans, subscriptions, billing, feature access, platform settings and platform logs. 2FA is mandatory. |
| Platform staff (support, billing) | Limited platform roles. Support can read tenant data only with the tenant's consent, time-limited, and audited (decision D8). |

### 2.2 Tenant level
| Default role | Typical scope | Responsibilities |
|---|---|---|
| **Account Owner** | Entire tenant | Subscription and billing, tenant settings, assigns administrators. Cannot be removed while they are the only owner. |
| **HR Administrator** | Tenant or company | Full HR configuration and employee management. |
| **HR Officer** | Company or branch | Day-to-day employee records, documents, attendance and leave administration. |
| **Payroll Officer** | Company | Salary structures, payroll processing, loans, final settlements. |
| **Finance Approver** | Company | Approves payroll runs, loans and settlements. |
| **Manager** | Their reporting line | Team dashboard, approvals, team reports. |
| **Employee** | Self | Self-service: profile, attendance, leave, payslips, documents, requests. |
| **Auditor (read-only)** | Tenant or company | Read-only access to records and audit logs. |

One user can hold different roles in different tenants, and several roles within one tenant, each with its own scope.

---

## 3. Tenancy and account model

### 3.1 Hierarchy
```
Platform
└── Tenant (customer account; billing unit)
    └── Company (legal entity: CR number, VAT number, address, logo, settings)
        └── Branch (location: address, geofence, timezone, work calendar)
            └── Department ─┬─ Team
                            └─ (sub-departments)
```
- Every tenant has at least one company.
- Each employee belongs to **exactly one company at a time**. Moving between companies in the same tenant is recorded as a transfer (see open question Q6 about service continuity).
- Positions, designations and grades are defined per company in v1.

### 3.2 Users and memberships
- A **User** is a global identity (email, password, sessions). Phone login is postponed (D31).
- A **Tenant membership** links a user to a tenant and has a status: invited, active or deactivated.
- An **Employee** record may be linked to a membership. Employees don't need a login (decision D7). Logins without an employee record are allowed for roles such as an external accountant.
- A user who belongs to several tenants picks the active tenant after login. Tenant URLs are path-based: `/{tenantSlug}/...` (decision D4).
- The server always works out which tenant a request belongs to and checks membership and permission itself. It never trusts a tenant ID sent from the client.

### 3.3 Tenant lifecycle
`Pending verification → Trialing → Active → Past due → Suspended → Cancelled → Purged`

| State | Effect |
|---|---|
| Trialing | Full plan features for 14 days (decision D11). |
| Past due | Full access, with a warning banner to account owners for a 7-day grace period (Q12). |
| Suspended | Logins blocked, except that account owners can open the billing and export pages. No data is changed. Background jobs that notify employees are paused. |
| Cancelled | Read-only data export available for a 90-day retention window (Q12). |
| Purged | Tenant data permanently deleted after the retention window. The deletion is recorded in the platform log. |

Super administrators can suspend or reactivate a tenant manually. A reason is required and the action is audited.

### 3.4 Isolation guarantees (summary; details in ARCHITECTURE.md, Phase 2)
Isolation is enforced in four layers:
1. Server-side tenant context taken from the session.
2. A tenant-scoped data-access layer.
3. Composite database foreign keys that prevent references across tenants.
4. PostgreSQL row-level security.

Every module gets automated isolation tests (decision D5).

---

## 4. Subscriptions, plans and billing

- **Pricing model:** tiers priced per active employee per month (decision D11). Three tiers (Essentials / Professional / Enterprise), with payroll and loans in Professional and above. The owner sets prices and tier boundaries **(deferred: Phase 6, Q1)**.
- **Self-service signup** with a **14-day trial**. Sales-assisted onboarding is still possible through the super-admin console.
- **Plan definition:** price per employee, billing interval (set with pricing; **deferred: Phase 6, Q1**), included modules (feature flags), and usage limits.
- **Usage limits** (enforced on the server):
  - active employees
  - companies (legal entities)
  - branches
  - admin users
  - file storage (GB)
- **Feature access:** each module or sub-feature is a feature flag. The plan sets the defaults, and a super administrator can override them per tenant. A disabled feature is hidden in the UI **and** rejected on the server.
- **Limit behaviour:** at 80% of a limit, show a warning. At the limit, block new additions (for example, a new employee) with an upgrade prompt. Existing data is never blocked.
- **Invoices:** a monthly or annual invoice per tenant, prorated when the plan changes mid-cycle, with **15% VAT** shown. The invoice includes the seller's and the customer's VAT numbers.
- **ZATCA e-invoicing for Dm HR's own invoices:** if the company selling Dm HR is registered in Saudi Arabia, these invoices probably have to meet ZATCA e-invoicing requirements. How to comply (a compliant invoicing provider, or our own integration) is decided in Phase 6. The default is a provider that is already ZATCA-compliant **(deferred: Phase 6, Q2)**. This concerns Dm HR's own billing only, not a feature for tenants.
- **Payment provider:** a Saudi gateway with **mada**, Visa/Mastercard and Apple Pay support (for example Moyasar, Tap, HyperPay or PayTabs). Default shortlist: Moyasar or Tap **(deferred: chosen before Phase 6, Q3)**. Card data never touches Dm HR servers (hosted fields or redirect).
- **Dunning:** automatic payment retries and reminder emails, then *past due*, then *suspended*.

---

## 5. Functional modules (summary)

Full requirements (features, business rules, states, permissions and acceptance criteria) are in **[MODULES.md](MODULES.md)**. Calculations are in **[CALCULATIONS.md](CALCULATIONS.md)**.

| Code | Module | Summary |
|---|---|---|
| A | SaaS Administration | Tenants, plans, subscriptions, invoices, feature flags, usage limits, platform settings and logs |
| B | Company Management | Legal entities, profile and logo, settings, branches |
| C | Organization Management | Departments, teams, positions, designations, grades, hierarchy, org chart, work calendars |
| D | Users & Permissions | Users, RBAC, custom roles, granular permissions with branch and department scope, login history |
| E | Employee Management | Full employee record and lifecycle (hire → promotion/transfer → resignation/termination → rehire), effective-dated history |
| F | Document Management | Categorized secure documents, expiry tracking and reminders, access control, version history |
| G | Attendance | GPS/geofence, rotating QR and manual attendance; corrections; lateness, early departure, absence, breaks, overtime |
| H | Shifts | Fixed, rotating, night and split shifts; weekly/monthly schedules; holidays; rest days; Ramadan schedules |
| I | Leave | Saudi-preset and custom leave types, policies, accrual, balances, carry-forward, requests, calendar |
| J | Payroll | Salary structures and components, payroll periods and runs, social-insurance contributions, approval, locking, payslips, adjustments and reversals |
| K | Loans & Advances | Loans, salary advances, repayment schedules, payroll deductions |
| L | End-of-Service & Final Settlement | Configurable end-of-service rule sets (Saudi preset), leave encashment, loan recovery, settlement statement |
| M | Employee Self-Service | Employee portal (web and mobile) |
| N | Manager Portal | Team dashboard, approvals, team reports |
| O | Approval Workflow Engine | One configurable engine for every approval-based operation |
| P | Notifications | In-app, email and push notifications, user preferences |
| Q | Reports & Analytics | Standard reports and workforce analytics, exported to Excel and PDF |

**Release scope:** the initial commercial release (v1.0) includes modules A–Q. Nothing is cut without the owner's approval.

---

## 6. Calculation principles (summary)

Full specification: **[CALCULATIONS.md](CALCULATIONS.md)**.
- All money uses exact decimal arithmetic. Floating-point numbers are never used for money. Values are stored with 4 decimal places and rounded to 2 decimals (halalas) **per payslip line** (decision D9).
- Every rule (proration basis, daily-rate divisor, overtime formula, accrual method, end-of-service tiers, wage bases) is **configurable**. Saudi Labor Law **presets** ship as defaults, and each preset value has a recorded source and verification status.
- Rules and rates are **effective-dated**. A recalculation of a past period uses the rules that applied in that period.
- Calculation code is a pure, side-effect-free library with golden test cases (see the worked examples in CALCULATIONS.md).
- Locked payroll can't be changed. Corrections go through adjustments or reversals.

---

## 7. Approval workflows (summary)

One reusable engine (module O) handles approvals for leave, attendance corrections, overtime, payroll runs, loans and advances, final settlements and HR requests. It supports:
- sequential, parallel (all or any) and conditional steps
- approvers resolved dynamically: direct manager, the manager N levels up, department head, a role within scope, or a named user
- delegation, reassignment, escalation on SLA breach
- cancellation, mandatory rejection reasons, and an immutable history

The core engine is delivered in Phase 5. Delegation, escalation and the designer UI come in Phase 14 (decision D15). Details: MODULES.md §O.

---

## 8. Notifications (summary)

Channels: in-app (real-time over Socket.IO), email (Nodemailer) and mobile push (Expo). Each user chooses channels per event category, except for mandatory security notifications. Event matrix: MODULES.md §P.

---

## 9. Reports (summary)

Standard reports for employees, attendance, leave, payroll, departments, overtime, loans and turnover, plus workforce analytics dashboards. Every report has date and organization filters, respects the user's permission scope, and exports to Excel and PDF with Arabic rendered correctly. Catalogue: MODULES.md §Q.

---

## 10. Localization

| Topic | Requirement |
|---|---|
| Languages | Arabic (default for new tenants) and English. Each user picks their own language. Every UI string, email, push message, PDF and export is translated. |
| Direction | Full RTL for Arabic and LTR for English, using logical CSS properties. Mixed-direction text (Latin names inside Arabic text) displays correctly. |
| Bilingual data | Organization names, leave types, salary components and document categories have Arabic and English names. Employees have Arabic and English full names (first, father, grandfather, family). |
| Calendars | Dates are stored in Gregorian. The Hijri (Umm al-Qura) date can be shown alongside, as a per-user preference. Hijri date entry is supported on identity-record and document expiry dates (D25, DESIGN_SYSTEM §3.3). |
| Week | Configurable per company. Default work week Sunday–Thursday, rest days Friday–Saturday. |
| Numbers | Western digits (0–9) by default, with an optional user preference for Eastern Arabic digits (٠–٩). |
| Currency | SAR, displayed as "SAR" or "ر.س" according to language, with 2 decimal places. |
| Phone | E.164 format with Saudi (+966) as the default. |
| Time zone | Per branch (default Asia/Riyadh). Timestamps are stored in UTC. |
| Fonts | IBM Plex Sans with IBM Plex Sans Arabic, and IBM Plex Mono for codes (D23, DESIGN_SYSTEM §3.1). |

---

## 11. Mobile applications

The mobile apps serve **employees and managers** (decision D14). Administration stays on the web. React Native with Expo, for Android and iOS.

| Area | Capabilities |
|---|---|
| Authentication | Login with email and password (phone login postponed, D31), password reset, optional biometric unlock of the stored session (Face ID / fingerprint) |
| Attendance | Check in/out with GPS and geofence validation, rotating-QR scan, breaks, my attendance history, correction requests |
| Leave | Balances, apply, cancel, history, team calendar (managers) |
| Payroll | Payslip list and PDF view/download |
| Documents | View my documents, upload requested documents |
| Requests | Submit and track HR requests |
| Manager | Approve or reject with reasons, team attendance today, team leave calendar |
| Notifications | Push and in-app inbox, announcements |

- **Online-only in v1.** Check-in requires a network connection. Offline queuing is deferred (decision D14).
- Mock-location detection (Android) and accuracy capture are best-effort anti-spoofing signals and are recorded with every check-in (MODULES.md §G).
- The mobile apps use a versioned HTTP API, because Server Actions are for the web only.

---

## 12. Non-functional requirements

Targets marked † were approved on 2026-12-08 (Q10).

### 12.1 Security
- Argon2id password hashing. Passwords are never stored or logged in plaintext.
- Email verification. Password reset with single-use, time-limited tokens.
- Mandatory 2FA (TOTP) for super administrators. Optional 2FA for tenant users, which a tenant can make mandatory for its admin roles.
- Server-side authorization on every Server Action and API endpoint. Permission checks in the UI only shape what the user sees.
- Tenant isolation as in §3.4. Automated isolation tests are a release gate.
- Private file storage. Files are reached only through short-lived signed URLs issued after a permission check.
- Rate limits on authentication, password reset and public endpoints, plus per-tenant API rate limits.
- Zod validation of every input on the server.
- Secrets live in environment or secret-manager variables, never in the repository.
- Security headers (CSP, HSTS and others) and CSRF protection on cookie sessions.
- Session management: users can list and revoke their sessions. Idle timeout and absolute lifetime are configurable.

### 12.2 Privacy (Saudi PDPL)
- Data minimization: Dm HR doesn't store sensitive categories it doesn't need. For example, Ramadan working hours come from schedule assignment, **not** from a stored religion field (see MODULES.md §H).
- The hosting region for data and files will be checked against PDPL data-transfer rules **(deferred: Phase 2, Q4)**.
- Salary, bank and identity-document fields are protected by dedicated permissions and recorded in the audit log when viewed or exported.
- Exporting a tenant's data, and purging it after cancellation, are supported.

### 12.3 Audit
- Every create, update and delete on business records writes an audit entry: who, when, tenant, entity, before and after values, IP and user agent.
- Sensitive reads are audited: salary views, document downloads, payslip downloads, report exports.
- Audit logs are append-only and can't be edited by any tenant role. Proposed retention: 7 years† for payroll and financial records.

### 12.4 Performance and scale†
- p95 server response under 500 ms for standard pages and actions at the target load.
- Payroll calculation for 1,000 employees finishes in under 60 s as a background job, with progress shown.
- Lists are paginated on the server. No unbounded queries.
- Designed for tenants with up to 10,000 employees, and for horizontal scaling of web, realtime and worker services.

### 12.5 Availability, backup and recovery†
- 99.9% monthly availability target for the web app and API.
- Neon point-in-time recovery. RPO ≤ 15 minutes, RTO ≤ 4 hours.
- Object storage versioning. A documented restore procedure, tested every quarter.

### 12.6 Accessibility and compatibility
- WCAG 2.1 AA for the core flows. Full keyboard navigation and screen-reader labels in both languages.
- Browsers: the current and previous major versions of Chrome, Edge, Safari and Firefox.
- Mobile: iOS and Android versions supported by the current Expo SDK.

### 12.7 Quality
- Strict TypeScript. Automated tests for the areas listed in the master prompt §12, both success and failure cases.
- The application stays working after every phase. Database migrations are kept in version control and every migration runs forward.

---

## 13. Permissions model (summary)

- A permission is a code in the form `module.resource.action`, for example `payroll.run.approve` or `employee.salary.view`.
- A role is a set of permissions. A role assignment has a **scope**: whole tenant, company, branch or department (plus "own reporting line" for managers and "self" for employees).
- Effective access = the union of all of a user's role assignments within the active tenant, each limited to its scope.
- Sensitive permission groups are separate and off by default: salary and bank data, identity documents, payroll, audit logs.
- Nobody can approve their own request, even when they hold the approver role.
- The full permission catalogue and default role matrix are in PERMISSIONS.md (Phase 2).

---

## 14. Open questions: resolved 2026-12-08

The owner approved every proposed default on 2026-12-08. For Q1–Q5 the default is to settle the question in the phase named.

| # | Question | Approved default |
|---|---|---|
| Q1 | Plan names, prices per employee, tier limits and which modules each plan includes | Three tiers (Essentials / Professional / Enterprise), with payroll and loans in Professional and above. Pricing set by the owner. |
| Q2 | How to meet ZATCA e-invoicing for Dm HR's own invoices | Use a payment/invoicing provider that is already ZATCA-compliant; decide in Phase 6. *Decided by D35: our own integration.* |
| Q3 | Payment provider | Moyasar or Tap (mada, Apple Pay, recurring billing); decide before Phase 6. *D34: provider interface now, gateway chosen later. Resolved by D88: Moyasar.* |
| Q4 | Data residency: is hosting outside Saudi Arabia acceptable for the target customers? | Check in Phase 2. Disclose the region to customers in the terms of service. |
| Q5 | Which Saudi Labor Law preset values to confirm with a legal advisor | Everything marked "verify" in CALCULATIONS.md §10 |
| Q6 | Transfer between companies in the same tenant: does service continue, or is a final settlement made? | Configurable per transfer, default **service continues** |
| Q7 | Payroll proration preset for joiners and leavers: calendar days or a fixed 30-day month | Calendar days for proration; ÷30 for daily-rate deductions (see CALCULATIONS.md §3) |
| Q8 | HR requests: should Dm HR generate letters (salary certificate, experience letter) from templates, or does HR upload the response? | HR uploads the response in v1. Generating letters from templates is deferred. |
| Q9 | Bank salary transfer file: WPS is out of scope. Is a generic payment export (CSV/Excel of net pay with IBAN) acceptable? | Yes, a generic register export only |
| Q10 | Non-functional targets marked † in §12 | As proposed |
| Q11 | An "Auditor (read-only)" default role, and limited platform staff roles | Include both |
| Q12 | Data retention after cancellation and the past-due grace period | 90 days and 7 days |

---

## 15. Decision log

| ID | Decision | Approved |
|---|---|---|
| D1 | Default git branch `main` | 2026-12-08 |
| D2 | Monorepo with pnpm workspaces and Turborepo; the existing Next.js scaffold moves to `apps/web` (Phase 4) | 2026-12-08 |
| D3 | Target market: **Saudi Arabia only** (for now) | 2026-12-08 |
| D4 | Path-based tenant routing `/{tenantSlug}/…` | 2026-12-08 |
| D5 | Shared database, `tenantId` on every tenant record, composite FKs, PostgreSQL RLS | 2026-12-08 |
| D6 | BetterAuth handles identity only; tenancy, memberships and RBAC live in Dm HR's own tables | 2026-12-08 |
| D7 | Login with email or phone; a login is optional for each employee. *Amended by D31: email only for now.* | 2026-12-08 |
| D8 | Platform admin inside the web app under `/platform` with mandatory 2FA; support access only with tenant consent, audited | 2026-12-08 |
| D9 | Currency per company (SAR); monthly pay frequency in v1; configurable proration; rounding to 2 decimals per line | 2026-12-08 |
| D10 | Web, realtime and worker services hosted on one container platform | 2026-12-08 |
| D11 | Self-service signup, 14-day trial, per-employee pricing | 2026-12-08 |
| D12 | Saudi end-of-service preset plus custom rule sets | 2026-12-08 |
| D13 | Rotating, signed QR codes for QR attendance | 2026-12-08 |
| D14 | Mobile apps for employees and managers; online-only in v1 | 2026-12-08 |
| D15 | Core workflow engine and in-app notifications moved into Phase 5 | 2026-12-08 |
| D16 | Approved tooling: pnpm, Turborepo, pg-boss, next-intl and i18next, decimal.js, Vitest, Playwright, headless-Chromium PDFs, exceljs, Recharts, TanStack Table, React Hook Form, date-fns, Expo Push, Sentry | 2026-12-08 |
| D17 | Payroll supports a **configurable social-insurance contribution** (employee and employer percentages, eligibility rules, wage base, cap and floor, effective-dated rates) with a Saudi preset. This is not a GOSI integration. | 2026-12-08 |
| D18 | Open questions Q1–Q12 resolved with their proposed defaults (§14). Flexible core-hours shifts are **not** in v1, because they weren't in the master prompt. | 2026-12-08 |
| D19 | Data residency (resolves Q4): database, app hosting and storage in **Frankfurt (aws-eu-central-1)**, since Neon has no Middle East region. PDPL transfer safeguards (processor agreements and SCCs, transfer risk assessment, privacy-notice disclosure) completed before launch. Production compute always on. Standard Postgres only, so a Saudi-hosted deployment stays possible (ADR-0006) | 2026-12-08 |
| D20 | A Saudi-licensed SMS provider for phone verification, OTP and reset, chosen in Phase 5. *Deferred by D32.* | 2026-12-08 |
| D21 | Employee numbers unique **per tenant**, with a prefix per company; unchanged through transfers and rehires | 2026-12-08 |
| D22 | Additional test tooling: fast-check, @axe-core/playwright, jest-expo + React Native Testing Library, k6 (Phase 17) | 2026-12-08 |
| D23 | Fonts: IBM Plex Sans + IBM Plex Sans Arabic + IBM Plex Mono, self-hosted on the web, embedded in PDFs, bundled in the mobile apps (DESIGN_SYSTEM §3.1) | 2026-12-08 |
| D24 | Visual direction: teal primary on slate neutrals; light theme only in v1 (DESIGN_SYSTEM §2) | 2026-12-08 |
| D25 | Hijri date entry only on identity-record and document expiry dates; the picker opens in Hijri for Iqama, national ID and border number (DESIGN_SYSTEM §3.3) | 2026-12-08 |
| D26 | The npm lockfile and build output are deleted; the scaffold moves into `apps/web` (carries out D2) | 2026-12-08 |
| D27 | Each developer uses a Neon dev branch in Frankfurt. A bootstrap script creates the four database roles (owner, app, platform, jobs) and writes their connection strings into the local `.env`. CI uses a temporary branch per run. | 2026-12-08 |
| D28 | Local development services run in Docker Compose: **RustFS** for S3-compatible storage and **Mailpit** for email. RustFS replaces the approved MinIO, because MinIO's Docker image is no longer published. | 2026-12-08 |
| D29 | CI on GitHub Actions; the workflow is in the repository and the remote is added later | 2026-12-08 |
| D30 | Tooling pins and additions from Phase 4 setup: TypeScript 6.0.3 (the newest the lint tooling supports); Prisma 7.10.1 (`latest` on npm is an 8.0 release candidate); Prettier for formatting; Playwright's `playwright-core` with Chromium for PDFs (ADR-0012); Fontsource packages as the IBM Plex font files embedded in PDFs (D23) | 2026-12-08 |
| D31 | Login is **email only** for now. Phone-number login and phone verification are postponed; every login has an email. Amends D7 (a login stays optional per employee). | 2026-12-08 |
| D32 | One-time codes (email verification, password reset, email-based two-factor) are sent **by email**. No SMS provider is needed for now; D20 is deferred until phone login returns. | 2026-12-08 |
| D33 | Self-service signup ships in Phase 5 in part: user, email verification, tenant (trialing) and the account-owner membership. Phase 6 adds the subscription and Phase 7 the first company and onboarding wizard to the same flow. | 2026-12-08 |
| D34 | Payments go through a **payment-provider interface**. Phase 6 ships it with a test provider only; the gateway (Q3) is chosen later, so real payments can't be taken until one is added. Card data never touches Dm HR servers. Resolves the timing of Q3. | 2026-12-08 |
| D35 | ZATCA e-invoicing for Dm HR's own invoices is our **own integration** with ZATCA's platform (UBL 2.1 XML, invoice hash chain, cryptographic stamp, QR code, compliance onboarding and clearance), built and tested against ZATCA's sandbox in Phase 6. Production onboarding needs the selling company's VAT registration. Resolves Q2 (replaces the provider default). | 2026-12-08 |
| D36 | Plan prices and limits are **placeholders** seeded for the three tiers and edited by super admins in the console (plans are versioned). The owner sets the real numbers before launch. Applies Q1. | 2026-12-08 |
| D37 | When a trial ends without a paid subscription, the tenant is **suspended**: members can't sign in, and the account owner can still open billing (to subscribe) and export. No data changes. Reminder emails go 3 days and 1 day before the trial ends. | 2026-12-08 |
| D38 | The billable quantity is **active employees** on the billing date, with no minimum. Until employee records exist (Phase 8), subscriptions invoice SAR 0. | 2026-12-08 |
| D39 | The **admin users** limit counts active members with at least one permission beyond self-service (`self.*`). *Clarification (approved 2026-12-08, Phase 6 build):* self-service also includes viewing the org chart (`org.chart.view`), which the Employee role gives everyone; otherwise every employee would count as an admin user. | 2026-12-08 |
| D40 | Phase 6 platform settings cover seller details for invoices, ZATCA onboarding and the maintenance banner. Each **preset** (leave types, holidays, social insurance, end-of-service rules, document categories) is built with its module (Phases 7–12). **Editable email templates** come with the notification engine (Phase 14). | 2026-12-08 |
| D41 | Phase 7 builds **all of Modules B and C**, including the company payroll, attendance and leave settings and the branches' geofences and QR stations, though nothing reads them until Phases 9–11. What needs employee records waits for Phase 8: branch managers, department heads, team leads and the people org chart with an "as of" date. Assigning leave, social-insurance and end-of-service rule sets to a company comes with those rule sets (Phases 10–12). The kiosk display and QR punching are Phase 9. | 2026-12-08 |
| D42 | The **onboarding wizard** requires the first company: account owners land in it until one exists. Branches, departments, the holiday calendar and inviting admins can be skipped and resumed from a setup checklist on the home page. Leave presets join the wizard in Phase 10 and the employee import in Phase 8. | 2026-12-08 |
| D43 | **Saudi public holidays** are proposed per year, not maintained centrally: Founding Day (22 Feb) and National Day (23 Sep), plus both Eids estimated from the Umm al-Qura calendar (built into Node, no new package), 4 days each. HR reviews and edits the dates before saving them to a calendar. The day counts and Hijri dates stay **VERIFY** (CALCULATIONS §10 #23, Q5). | 2026-12-08 |
| D44 | **Company logos** are PNG or JPG only, up to 2 MB, stored privately (narrows MODULES B, which also allowed sanitized SVG: no sanitizer dependency, no script risk). SVG can be added later. | 2026-12-08 |
| D45 | Phase 8 builds the **employee lifecycle except salary**: hire, confirmation, probation extension, promotion, transfer, resignation, termination and rehire, approved through the workflow engine. Exits record the exit date, last working day, reason and exit type; the final settlement they start is added in Phase 12. Bank and identity details come now; the salary structure assignment and salary changes come with payroll in Phase 11. | 2026-12-09 |
| D46 | **Employee accounts in Phase 8:** HR invites an employee from their record; the account is linked to that employee and gets the Employee role. Employees can see their own profile and documents and upload the documents HR requested. The rest of the self-service portal is Phase 13. | 2026-12-09 |
| D47 | **Employee documents** accept PDF, JPG and PNG only, up to 20 MB, checked by content (magic bytes). Word and Excel files can be added later. | 2026-12-09 |
| D48 | **Read-only organization pages:** view permissions for companies, branches, structure and calendars are added to the catalogue and given to the HR officer, payroll officer, finance approver and auditor templates, so they can open those pages without edit controls (resolves the Phase 7 note: their "V" in PERMISSIONS §6 had meant the org chart only). QR kiosk pairing stays with `kiosk.manage`. | 2026-12-09 |
| D49 | **Punching in Phase 9 (before the mobile apps):** the server checks for every method are built and tested now: GPS geofence, rotating QR token and replay, duplicate-punch window, server time. Employees punch on the web when the company allows it (preset: off). Web check-in asks the browser for its location and applies the same geofence rule. The kiosk display page shows the rotating QR now; employees scan it with the mobile app in Phase 15. | 2026-12-09 |
| D50 | **Overtime in Phase 9 is paid only:** approved overtime is marked for payment (payroll uses it in Phase 11). The choice between pay and time off in lieu, and the leave credit, arrive together with leave balances in Phase 10. | 2026-12-09 |
| D51 | **Approvers for attendance corrections and overtime:** the employee's direct manager, then HR administrators (the same preset as the Phase 8 lifecycle events). Without a manager, the first step falls back to HR administrators; the requester never approves their own request. | 2026-12-09 |
| D52 | **Overtime as time off (completes D50):** the employee chooses pay or time off in lieu when requesting or submitting overtime; HR chooses when HR submits for the employee. The approvers see the choice. Approved time off is credited as hours of the compensatory leave type. | 2026-12-09 |
| D53 | **Cancelling leave:** a pending request is withdrawn at once. Approved leave that hasn't started is cancelled through a leave-cancellation request approved by the manager, and the days return on approval. Once leave has started, HR cuts it short or cancels it directly, with a reason. | 2026-12-09 |
| D54 | **Preset leave types:** every Saudi preset is created for each company with the values in CALCULATIONS §10, marked "to be confirmed". Iddah leave is created inactive, with no duration, until HR sets one; paternity leave is 3 days. HR can edit any preset. | 2026-12-09 |
| D55 | **Balance checked for a request:** the balance projected to the leave's start date, so days that will have accrued by then (within the leave year) can be booked ahead. A leave type can still forbid requests in advance. | 2026-12-09 |
| D56 | **Duplicate-punch window preset:** 2 minutes. A punch of the same type within 2 minutes of the last one is ignored; each company can change it (0–60 minutes, 0 turns it off). | 2026-12-10 |
| D57 | **Payroll run approval:** the payroll officer calculates and submits a run; the company's Finance Approver approves it through the workflow (account owners as fallback); then a holder of `payroll.run.lock` locks it. | 2026-12-10 |
| D58 | **Salary records:** a holder of `employee.salary.manage` records a dated salary (structure and amounts) with a reason, directly, without approval. Every change is audited, and a change that affects an open run marks it stale. | 2026-12-10 |
| D59 | **Loans and advances:** approved by the manager, then the Finance Approver (HR as fallback). An installment above the cap (LN-02) is refused by preset; a loan type can instead allow it with the employee's documented consent. | 2026-12-10 |
| D60 | **Payroll reports in Phase 11:** each run's register, totals by component, social-insurance totals, comparison with the previous period and the net-pay payment export. The cross-period payroll reports with filters and Excel/PDF exports come with Module Q in Phase 16. | 2026-12-10 |
| D61 | **The leaver's final salary is paid in the final settlement:** its unpaid-salary line covers every month after the employee's last closed payroll run, calculated by the payroll engine up to the last working day (FS-01). From then on, regular runs leave the employee out for those months. | 2026-12-11 |
| D62 | **Final settlement approval:** the payroll officer calculates and submits it; the company's Finance Approver approves it through the workflow (HR Admin as fallback). The submitter never approves their own settlement. | 2026-12-11 |
| D63 | **Notice-period compensation preset:** unserved notice days = notice period (employee 30, employer 60) − the days from the notice date to the last working day. Amount = unserved days × full monthly wage ÷ 30. It is owed to the employee when the employer ended the contract and by the employee when they resigned, and it can be overridden with a reason. | 2026-12-11 |
| D64 | **EOS exit factors:** in the Saudi preset the "other" exit type takes factor 1 (editable in the rule set). An Art. 87 exception is a checkbox with a required reason on the settlement; it gives a resignation factor 1 (EOS-05). | 2026-12-11 |
| D65 | **Profile change requests:** an employee can ask to change their mobile, personal email, address, marital status, emergency contacts and dependants. HR approves through the workflow (HR Admin, account owners as fallback) and the change is applied on approval. Names, identity documents, nationality and bank accounts stay HR-only. | 2026-12-12 |
| D66 | **HR requests:** routed to HR only (HR Admin, account owners as fallback), who approve and upload the response document. Preset types per company: salary certificate, experience letter and general request; HR can add types with simple form fields. | 2026-12-12 |
| D67 | **Bulk approval:** an approver can approve several leave, attendance-correction and overtime tasks at once. Each is still checked on its own and failures are reported. Loans, payroll, settlements, HR requests and profile changes are decided one by one, and rejection always needs a reason, one by one. | 2026-12-12 |
| D68 | **Team reports in Phase 13:** an attendance and leave summary per team member for a date range (days present, late and absent, overtime hours, leave days by type), on screen and as an Excel export. Cross-module reports wait for Module Q in Phase 16. | 2026-12-12 |
| D69 | **Delegation:** an approver delegates their approvals to any active member for a date range, for all or selected request types. Payroll runs, payroll adjustments, loans and settlements go only to a delegate who can already see that data. Tasks assigned during the period, and the approver's open tasks when it starts, go to the delegate; the history shows who acted on whose behalf. A workflow admin can set a delegation for an absent approver | 2026-12-12 |
| D70 | **Escalation:** when a step's SLA passes the approver is reminded; if the task is still open after another SLA period it moves to the approver's own manager (else the step's fallback role, preset HR Admin), both are notified and the history records it. Preset definitions have no SLA until HR sets one in the designer | 2026-12-12 |
| D71 | **Email defaults** follow the MODULES P event matrix: approvals, requests, documents, payroll, employees (probation) and subscription notifications are emailed by default; attendance and announcements are in-app and push only. Each member can turn channels on and off per category; security emails are mandatory. The existing document-expiry and probation emails follow the preferences | 2026-12-12 |
| D72 | **Push in Phase 14:** the device table and sending through the Expo Push HTTP API (with receipts and retries) and push in the preferences are built now; the mobile apps register devices in Phase 15 | 2026-12-12 |
| D73 | **Mobile packages (Phase 15):** Expo modules (router, secure storage, location, camera for QR scanning, notifications, biometrics, document picking, files and sharing, fonts, localization), i18next, the BetterAuth Expo client, and jest-expo with React Native Testing Library (D22). Sentry for mobile waits for Phase 18 monitoring, like the web | 2026-12-12 |
| D74 | **One mobile app** ("Dm HR", `com.dmhr.app`) for employees and managers. Everyone gets the employee screens; Approvals and Team appear for members whose permissions allow them | 2026-12-12 |
| D75 | **Phone sessions last 30 days** (the existing absolute limit) without the 12-hour idle limit. Members can turn on Face ID or fingerprint to open the app. Phone sessions are listed and revocable on the web like any other | 2026-12-12 |
| D76 | **Store builds:** the project is prepared for EAS (build profiles, app config, permission texts, icons, versions) and checked locally (expo-doctor, Android and iOS bundles, tests). The owner runs `eas build` and `eas submit` with their Expo, Apple and Google accounts, following SETUP.md | 2026-12-12 |
| D77 | **Report formulas:** turnover = leavers in the period ÷ average headcount ((start + end) ÷ 2), split into voluntary (resignation) and involuntary; retention = employees employed at the start and still employed at the end ÷ headcount at the start; average tenure = mean years of service of active employees at the end date; attendance rate = days present (late and partial included) ÷ scheduled working days (leave and holidays excluded); leave liability = available balance × the daily wage the final settlement uses for leave encashment. Defined in CALCULATIONS.md with golden cases. | 2026-12-12 |
| D78 | **Money in reports needs `report.payroll.view`:** overtime cost, leave liability, settlement and end-of-service provision amounts show only to members who hold it. Without it, overtime and leave reports show hours and days only. Loan reports keep `report.loan.view`. | 2026-12-12 |
| D79 | **Exports run in the background:** every Excel and PDF export is a worker job (at most 50,000 rows), stored privately; the member is notified with a download link, and files expire after 7 days. Exports are audited. On screen, reports show paginated results. | 2026-12-12 |
| D80 | **Workforce dashboard computed live:** the last 12 months, computed from the effective-dated records and locked payroll runs when the page opens (no snapshot table), with Recharts (D16). | 2026-12-12 |
| D81 | **Malware scanning**: every upload is scanned by ClamAV (the open-source scanner, run as its own container next to the app) when the upload is confirmed, before the file can be used. An infected file is refused, deleted and recorded in the audit log; the member is told why. If the scanner can't answer, the upload waits and the member is asked to try again (it never goes through unscanned). Required in production. | 2026-12-13 |
| D82 | **The "target load" of §12.4**: one tenant of 10,000 employees with 200 HR and manager members using the web at once, and a morning burst of 50 check-ins per second (3,000 a minute) from the mobile app; p95 under 500 ms with under 1% errors. Measured with the k6 scripts on staging (Phase 18) before launch and then monthly. | 2026-12-13 |
| D83 | **Penetration test**: Phase 17 does the internal security review and automated checks and fixes what they find; an external penetration test by an independent firm, arranged by the owner, runs on staging before launch (Phase 18), and its high and critical findings are fixed before go-live. | 2026-12-13 |
| D84 | **Realtime on several servers**: no extra component (Redis or a Socket.IO adapter). Each realtime server already receives every event from the database and delivers it to its own connections, and connections use WebSockets only, so servers can be added behind the load balancer as they are. | 2026-12-13 |
| D85 | **Tenant purge** (built with Phase 17, completes Q12): a cancelled tenant's data is deleted for good once its 90-day export window ends, by a daily job: its stored files and every record with its ID. Kept: Dm HR's own invoices, credit notes, payments, the billing profile they were issued to, the subscription and usage history (the platform's tax and billing records), and the payroll and financial audit entries (7 years, §12.3). The tenant is marked purged; its address stays reserved. Members' own sign-in accounts stay (they may belong to other workspaces). | 2026-12-13 |
| D86 | **Hosting: Render, Frankfurt** (completes D10 and D19), next to the Neon database. The web app and the realtime server run as web services (two instances each), the worker as a background worker, and ClamAV as a private service with a disk. One `render.yaml` blueprint in the repository describes all four. Deploys are started by hand from a commit that passed CI: the database is migrated first, then the services restart (DEPLOYMENT.md). | 2026-12-13 |
| D87 | **Files and email: AWS in Frankfurt (eu-central-1).** Files in a private, versioned, encrypted S3 bucket (old versions kept 35 days, then deleted); email through Amazon SES over SMTP, from a verified domain with SPF, DKIM and DMARC. | 2026-12-13 |
| D88 | **Payment gateway: Moyasar** (resolves Q3). Cards (mada, Visa, Mastercard) are saved with Moyasar's own card form on a Dm HR page: the payer approves a 1.00 SAR check that is cancelled straight away, and Moyasar keeps the card. Invoices are then charged to the saved card. Card numbers go only to Moyasar. Built and tested against Moyasar's test mode; the owner opens the merchant account and supplies the live keys. Apple Pay comes later (it needs Apple domain verification). | 2026-12-13 |
| D89 | **Monitoring: Sentry (EU region) and uptime checks** (completes D16). Errors from the web app, worker, realtime server and mobile app go to Sentry with personal data removed (no user, cookies, headers, request bodies, query strings or screenshots). Sentry uptime monitors check the health endpoints, cron monitors check the scheduled jobs, and an operations health check covers the job queues, failed jobs and the outbox. Alerts go by email. | 2026-12-13 |

---

## Appendix A — Glossary

| Term | Meaning |
|---|---|
| Tenant | A Dm HR customer account and its billing unit. Contains one or more companies. |
| Company | A legal entity (has a Commercial Registration number) inside a tenant |
| CR | Commercial Registration number (السجل التجاري) |
| Iqama | Residence permit for non-Saudi residents (الإقامة) |
| National ID | Saudi national identity card (الهوية الوطنية) |
| EOS / EOSB | End-of-service benefit (مكافأة نهاية الخدمة) |
| Social insurance | Contributions calculated on the contributory wage. Called GOSI contributions in Saudi practice, configured manually in Dm HR. |
| mada | Saudi debit card network |
| Hijri (Umm al-Qura) | The official Saudi lunar calendar |
| Effective-dated | A record that is valid from a start date to an optional end date, so history is kept |
| Payroll lock | The point after which a payroll run can't be changed; corrections need an adjustment or reversal |
| RLS | PostgreSQL row-level security |
