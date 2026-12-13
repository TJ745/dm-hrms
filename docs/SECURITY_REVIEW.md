# Dm HR — Security review (Phase 17)

**Date:** 2026-12-13 · **Scope:** the web app, mobile API, worker, realtime server and database as of Phase 16, against PRD §12.1 (security), §12.2 (PDPL) and §12.3 (audit). · **Status:** internal review done; the external penetration test is scheduled before launch (D83).

This is the internal half of D83: a control-by-control check of what the code does, automated checks, and the fixes made. An independent firm tests the deployed staging environment in Phase 18, and its high and critical findings are fixed before go-live.

---

## 1. Controls checked

| PRD §12.1 requirement | Where it lives | Result |
|---|---|---|
| Passwords hashed (Argon2id) | `@dmhr/auth` (ADR-0005); parameters re-measured on production hosts in Phase 18 | ✅ |
| Email verification and password reset | BetterAuth flows, single-use codes, rate limited per email and IP | ✅ |
| Two-step verification, mandatory for platform super admins | BetterAuth two-factor; platform console requires it | ✅ |
| Server-side authorization on every action | DAL `requirePermission` with scope; permission matrix, field-level and escalation suites (TESTING §4) | ✅ |
| Tenant isolation as a release gate | Four layers: tenant from the session (never the browser), DAL filters, RLS on every tenant table (107), the cross-tenant generator suite; CI blocks the merge | ✅ |
| Private storage, short-lived signed URLs | Private bucket, signed URLs ≤ 5 minutes, keys under the tenant's prefix, checked before signing | ✅ |
| **Malware scanning of uploads** | **Added in Phase 17 (D81):** ClamAV scans every upload before it can be used; fails closed | ✅ fixed |
| Rate limits: auth, reset, public | BetterAuth limiter + the Postgres limiter (`RULES`), client IP from a trusted proxy count | ✅ |
| **Rate limits: per-tenant API** | **Added in Phase 17:** `mobileApiPerTenant` (20,000 a minute) on top of 120 a minute per user | ✅ fixed |
| Zod on every input | Server Actions, mobile API, jobs and sockets validate with `@dmhr/validation` | ✅ |
| Secrets in environment variables | One validated env schema per app; nothing secret in the repo or the client bundle | ✅ |
| CSP, HSTS, framing, CSRF | Pages: CSP with a per-request nonce, HSTS, `frame-ancestors 'none'`, nosniff, Referrer-Policy. Server Actions: Next's Origin check; SameSite cookies. **`/api` responses lacked these headers; added in Phase 17** | ✅ fixed |
| Sessions listable and revocable, idle and absolute limits | 12 h idle, 30 days absolute; phones 30 days (D75); revocation drops realtime sockets | ✅ |
| Sensitive data never exposed to the unauthorized | DTOs per permission; money needs payroll permissions (D78); IBANs and identity numbers masked unless permitted; field-level suite | ✅ (see §3.1) |
| PDPL: sensitive fields audited | Salary, bank and identity views and exports audited | ✅ |
| PDPL: tenant export | The export page (every dataset as Excel), kept read-only for 90 days after cancellation (Q12) | ✅ |
| PDPL: purge after cancellation | **Built in Phase 17 (D85):** the daily `tenants.purge` job deletes the tenant's files and records once `purge_after` passes, keeping the platform's billing records and the payroll audit trail | ✅ fixed |
| Audit append-only, 7-year payroll retention | Grants allow INSERT only on `audit_log`; retention in DATABASE §7 | ✅ |

## 2. Automated checks run

| Check | Result |
|---|---|
| Raw SQL | No `$queryRawUnsafe` / `$executeRawUnsafe` in application code; the two `Prisma.raw` uses build column names from code constants, never input |
| HTML injection | One `dangerouslySetInnerHTML`: the two-step QR code, an SVG the server renders from the TOTP URI. React escapes everything else; report PDFs escape every cell |
| Dependency audit (`pnpm audit --prod`) | 9 advisories (3 high, 6 moderate), none reachable, see §3.2 |
| Typecheck, lint, unit, integration, RLS, isolation suites | Pass (see the Phase 17 report) |

## 3. Findings

### 3.1 Fixed in Phase 17

1. **Uploads weren't scanned for malware** (MODULES F, ADR-0011 said "added in Phase 17"). Fixed by D81.
2. **No per-tenant limit on the mobile API** (PRD §12.1). Added.
3. **`/api` responses had no security headers** (the proxy skips `/api`). next.config now adds them.
4. **ARCHITECTURE §16 claimed React's taint APIs were on; they weren't.** Next only offers them on React's experimental channel, which we don't run in production. The document now lists the controls that do exist (per-permission DTOs, `server-only` on server modules, permission-gated money).
5. **Tenant purge after cancellation wasn't built** (PRD §12.2, Q12). Built: D85.
6. **CI's typecheck failed on the storage test** (a `fetch` body type after a TypeScript update). Fixed.

### 3.2 Dependency advisories (not fixed: none is reachable; overrides need approval)

| Package | Severity | Reached through | Why it doesn't apply |
|---|---|---|---|
| `unzipper` ≤ 0.12.4 (zip slip) | high | `exceljs` | The flaw is in extracting to disk. Imports use `workbook.xlsx.load`, which unzips in memory with JSZip |
| `ws` 8.x < 8.23 (pong flood) | high | `socket.io-client` in the web app | Browsers use their own WebSocket; `ws` is the Node fallback, which the web app never runs. The realtime server's `ws` is already patched |
| `effect` ≤ 3.22.0 (ReDoS) | high | Prisma's CLI config loader | Runs only at migrate/generate time, on our own config |
| `uuid` < 11.1.1, `minimatch`, `glob` | moderate | `exceljs`; Expo and Jest tooling | `uuid`'s flaw needs a caller-supplied buffer (exceljs doesn't pass one); the others are build and test tooling |

**Proposed:** pnpm `overrides` to lift `ws` to ≥ 8.23 and `effect` to ≥ 3.22.1 (same major versions), once approved as a dependency change. `exceljs` 4.4.0 is the latest; its `unzipper` and `uuid` follow when it updates.

### 3.3 Residual risks to watch

- **Purge and backups.** A purged tenant's data still exists in Neon's point-in-time history and in noncurrent object versions until they age out; the retention of both is set in Phase 18 and stated in the privacy notice.
- **Kept audit entries** hold before-and-after values of payroll records for 7 years after a purge (PRD §12.3); deleting them when that period ends needs an audit retention job (not built yet).

- **Spreadsheet decompression bombs.** Imports are capped at 20 MB compressed but not checked for their unzipped size before `exceljs` reads them. Only members with import permissions can upload them (HR and payroll roles), and each import runs once per request; still, a guard on the unzipped size is a candidate fix if the penetration test or monitoring points at it.
- **The scanner is a single dependency.** If ClamAV is down, uploads wait (fail closed). Monitoring of the clamd container belongs to the Phase 18 runbook.
- **Load and latency** are measured on staging (D82); this review doesn't cover availability.

## 4. For the external penetration test (D83)

Suggested scope: the web app and mobile API on staging, with two tenants and every role from PERMISSIONS.md; the focus is tenant isolation (IDs from another tenant in every route and action), privilege escalation between roles, file upload and download (signed URLs, type confusion, malware), authentication (sign-in, reset, two-step, sessions, invitations), and the payment webhook. Out of scope: Neon, the storage provider and the email provider's own infrastructure.
