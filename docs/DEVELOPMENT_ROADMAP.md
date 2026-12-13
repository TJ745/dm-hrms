# Dm HR — Development Roadmap

| | |
|---|---|
| Version | 0.1 |
| Date | 2026-12-08 |
| Rule | Phases run in order. Each phase ends with product-owner approval. The application must keep working after every phase. |

## Status

| Phase | Name | Status |
|---|---|---|
| 0 | Repository inspection and planning | ✅ Approved 2026-12-08 |
| 1 | PRD and product requirements | ✅ Approved 2026-12-08 |
| 2 | Architecture and database design | ✅ Approved 2026-12-08 |
| 3 | UI/UX and design system | ✅ Approved 2026-12-08 |
| 4 | Project setup and infrastructure | ✅ Approved 2026-12-08 |
| 5 | Authentication, tenancy and permissions | ✅ Approved 2026-12-08 |
| 6 | SaaS administration and subscriptions | ✅ Approved 2026-12-08 |
| 7 | Company and organization management | ✅ Approved 2026-12-09 |
| 8 | Employee and document management | ✅ Approved 2026-12-09 |
| 9 | Attendance and shift management | ✅ Approved 2026-12-09 |
| 10 | Leave management | ✅ Approved 2026-12-10 |
| 11 | Payroll, loans and advances | ✅ Approved 2026-12-11 |
| 12 | Final settlement | ✅ Approved 2026-12-11 |
| 13 | Employee and manager portals | ✅ Approved 2026-12-12 |
| 14 | Approval and notification engines (advanced) | ✅ Approved 2026-12-12 |
| 15 | Mobile applications | ✅ Approved 2026-12-12 |
| 16 | Reports and analytics | ✅ Approved 2026-12-13 |
| 17 | Testing, security and optimization | ✅ Approved 2026-12-13 |
| 18 | Production deployment and commercial launch | ✅ Approved 2026-12-13 |

## Phases

| # | Phase | Main deliverables | Exit criteria |
|---|---|---|---|
| 0 | Repository inspection and planning | Inspection report, risks, decisions D1–D16 | Owner approval ✅ |
| 1 | PRD | `PRD.md`, `MODULES.md`, `CALCULATIONS.md`, this roadmap, `CHANGELOG.md` | PRD approved; open questions Q1–Q12 answered or deferred |
| 2 | Architecture and database design | `ARCHITECTURE.md`, `DATABASE.md` (ERD, tenancy and RLS design), `PERMISSIONS.md`, `API_AND_SERVER_ACTIONS.md`, `TESTING.md` strategy, ADRs, data-residency check (Q4) | Schema and isolation design approved |
| 3 | UI/UX and design system | `DESIGN_SYSTEM.md` and the design canvas: design tokens, typography (Latin + Arabic), component inventory, key screen designs in LTR and RTL, empty, loading and error states | Design system approved |
| 4 | Project setup and infrastructure | pnpm and Turborepo monorepo (scaffold moved to `apps/web`, D2), shared configs, CI, environment handling, Prisma 7 + Neon, first migration, worker (pg-boss), realtime skeleton, storage and email adapters, Expo skeleton, test harness | A clean checkout installs, builds, migrates, lints and passes tests in CI |
| 5 | Authentication, tenancy and permissions | BetterAuth + Argon2id, email verification and reset, 2FA, tenant context and routing, RBAC with scopes, RLS policies, audit log, rate limits, **core workflow engine and in-app notifications** (D15) | Isolation and permission test suites pass |
| 6 | SaaS administration and subscriptions | Module A: plans, feature flags, limits, payment provider, invoices with VAT, dunning, support access | Feature-restriction and billing-lifecycle tests pass |
| 7 | Company and organization management | Modules B and C, onboarding wizard | — |
| 8 | Employee and document management | Modules E and F, Excel import, expiry reminders (worker) | Lifecycle and document-access tests pass |
| 9 | Attendance and shift management | Modules G and H, kiosk QR, geofence | ATT-* and shift tests pass |
| 10 | Leave management | Module I | LV-* and balance concurrency tests pass |
| 11 | Payroll, loans and advances | Modules J and K, payslip PDFs | PAY-*, OT-*, SI-*, LN-* and immutability tests pass |
| 12 | Final settlement | Module L | EOS-* and FS-* tests pass |
| 13 | Employee and manager portals | Modules M and N (web) | — |
| 14 | Approval and notification engines (advanced) | Delegation, escalation and SLAs, workflow designer UI, email and push channels, preferences | Workflow and notification test suites pass |
| 15 | Mobile applications | Expo employee and manager apps, versioned mobile API, push | Store-ready builds for iOS and Android |
| 16 | Reports and analytics | Module Q, Excel and PDF exports | Reconciliation tests pass |
| 17 | Testing, security and optimization | Security review, penetration-test fixes, load tests, query tuning, malware scanning | Non-functional targets in PRD §12 met |
| 18 | Production deployment and commercial launch | Production infrastructure, backups and restore drill, monitoring, `DEPLOYMENT.md` runbooks, launch checklist | Launch approved |

## Approved changes to the original roadmap
- **D15 (2026-12-08):** the core workflow engine and in-app notifications move into Phase 5, because leave (10), payroll and loans (11) and settlement (12) depend on approvals. Phase 14 keeps the advanced workflow and notification features.
