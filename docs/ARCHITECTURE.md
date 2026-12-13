# Dm HR — System Architecture

| | |
|---|---|
| Version | 1.0 (approved 2026-12-08) |
| Date | 2026-12-08 |
| Related | [PRD.md](PRD.md), [DATABASE.md](DATABASE.md), [PERMISSIONS.md](PERMISSIONS.md), [API_AND_SERVER_ACTIONS.md](API_AND_SERVER_ACTIONS.md), [TESTING.md](TESTING.md), [adr/](adr/) |

Phase 2 decisions D19–D22 were approved on 2026-12-08 (§17).

---

## 1. Architectural principles

1. **Tenant isolation is enforced in four layers.** No single bug in one layer can expose another tenant's data (§6).
2. **The server is the only authority.** Identity, tenant, permissions, scope and plan features are worked out on the server for every request. Client-side checks only shape what the user sees.
3. **Business rules are pure code.** Calculations live in a framework-free package (`business-logic`) as pure functions over exact decimals, tested against the CALCULATIONS.md golden cases.
4. **A thin entry point, then a data access layer.** Server Actions, Route Handlers, jobs and socket handlers only parse input and call a `server-only` data access layer (DAL), which authenticates, authorizes, validates, writes the audit entry and runs inside a tenant transaction.
5. **Effective-dated and append-only where money or history is involved.** Ledgers, payroll and audit records are never edited. Corrections are new records.
6. **Standard PostgreSQL only.** No Neon-only database features in production code, so the database can be moved (for example to hosting inside Saudi Arabia) without rewriting the application (ADR-0006).
7. **Boring, durable infrastructure.** Postgres-backed jobs and outbox, a single region, and as few moving parts as possible until scale demands more.

---

## 2. System context

```mermaid
flowchart LR
  subgraph Users
    SA[Super admin]
    HR[HR / Payroll / Admin users]
    MG[Managers]
    EM[Employees]
    KI[QR kiosk display]
  end

  subgraph DmHR[Dm HR platform — single region]
    WEB[apps/web<br/>Next.js 16]
    RT[apps/realtime<br/>Socket.IO]
    WK[apps/worker<br/>pg-boss jobs]
  end

  MOB[apps/mobile<br/>Expo iOS/Android]

  DB[(Neon PostgreSQL)]
  S3[(S3-compatible<br/>private storage)]
  SMTP[SMTP provider]
  SMS[SMS provider]
  PUSH[Expo Push Service]
  PAY[Payment gateway<br/>mada / cards]
  SENTRY[Error monitoring]

  SA & HR & MG & EM --> WEB
  KI --> WEB
  EM & MG --> MOB
  MOB -->|HTTPS mobile API| WEB
  MOB & WEB -.->|WebSocket| RT
  WEB & WK & RT --> DB
  WEB & WK --> S3
  WK --> SMTP & SMS & PUSH
  WEB <-->|checkout / webhooks| PAY
  WEB & WK & RT --> SENTRY
```

---

## 3. Deployable units

| Unit | Technology | Responsibilities | Scaling |
|---|---|---|---|
| **apps/web** | Next.js 16 (App Router, Server Components, Server Actions, Cache Components), React 19, Tailwind v4, shadcn/ui | All web UI (tenant app, self-service, manager portal, platform admin), Server Actions, BetterAuth endpoints, mobile API, payment webhooks, kiosk page | Stateless; horizontal behind a load balancer |
| **apps/worker** | Node.js + pg-boss | Outbox relay, notifications (email, SMS, push), scheduled jobs (accruals, expiry reminders, escalations, dunning), payroll calculation, PDF and Excel generation (headless Chromium), purges | Horizontal: pg-boss distributes jobs safely (`SKIP LOCKED`) |
| **apps/realtime** | Node.js + Socket.IO | Live delivery of in-app notifications and counters. **It isn't critical:** everything it delivers is also stored in the database. | Horizontal: every instance `LISTEN`s and delivers to its own sockets, WebSockets only, no adapter (D84) |
| **apps/mobile** | Expo (React Native, TypeScript) | Employee and manager apps | Built and distributed with EAS |

All three server units ship as Docker images to **one container platform** (D10) in the **same region as the database** (D19): Render, Frankfurt (D86, `render.yaml`), with ClamAV as a fourth, private service.

---

## 4. Monorepo layout (pnpm workspaces + Turborepo; D2)

```
02-dm-hrms/
├─ apps/
│  ├─ web/                 Next.js 16
│  │  └─ src/
│  │     ├─ app/           routes (§5)
│  │     ├─ server/        server-only: tenant context, DAL, action helpers
│  │     ├─ features/      UI per module (components, forms, tables)
│  │     ├─ i18n/          next-intl setup
│  │     └─ proxy.ts       cheap redirects only (§7.3)
│  ├─ worker/              job handlers, schedules, outbox relay
│  ├─ realtime/            Socket.IO server
│  └─ mobile/              Expo app
├─ packages/
│  ├─ database/            Prisma 7 schema (multi-file), migrations, custom SQL, client factory, withTenant()
│  ├─ auth/                BetterAuth config, Argon2id hasher, session helpers
│  ├─ permissions/         permission catalogue, roles, scope evaluation (pure)
│  ├─ validation/          Zod schemas shared by web, mobile and worker
│  ├─ business-logic/      pure calculations (money, VAT, billing periods and proration; attendance, leave, payroll, SI, loans, EOS)
│  ├─ billing/             subscriptions, invoices, dunning, payment-provider interface, ZATCA orchestration (platform role)
│  ├─ zatca/               ZATCA e-invoicing: UBL 2.1 XML, signing (XAdES, secp256k1), QR, Fatoora API client
│  ├─ workflows/           approval engine (state machine + resolvers)
│  ├─ notifications/       templates, channel adapters (email, SMS, push, in-app)
│  ├─ storage/             S3 client, signed URLs, content-type checks
│  ├─ i18n/                ar/en message catalogues shared by web and mobile
│  ├─ ui/                  web design system (shadcn/ui based)
│  ├─ types/               shared TypeScript types
│  └─ config/              tsconfig, eslint and tailwind presets
└─ docs/
```

### 4.1 Dependency rules (enforced with ESLint `no-restricted-imports` and Turborepo package boundaries)

```mermaid
flowchart TB
  apps[apps/*] --> dal[apps/*/server DAL]
  dal --> database & auth & permissions & workflows & notifications & storage & businesslogic[business-logic] & validation & billing
  billing --> database & permissions & businesslogic & zatca
  workflows --> permissions & validation
  notifications --> i18n
  businesslogic --> types
  permissions --> types
  validation --> types
  ui --> i18n
```

- `business-logic`, `permissions` and `validation` are **pure**: no I/O, no Prisma, no `process.env`. They run in web, worker and mobile alike.
- **Only DAL modules may import `packages/database`** (`apps/web/src/server/**`, `apps/worker/src/**`, `apps/realtime/src/server/**`). UI code, `features/` and client components can't.
- Reading `process.env` is allowed only in each app's `env.ts`, which validates the environment with Zod at startup and fails fast on errors.
- Every DAL file starts with `import 'server-only'`.

---

## 5. Web application structure (apps/web)

### 5.1 Routes

| Route group | Path pattern | Audience |
|---|---|---|
| `(public)` | `/login`, `/signup`, `/verify-email`, `/reset-password`, `/invite/[token]`, `/select-tenant` | Anonymous users; users with more than one tenant |
| `(platform)` | `/platform/...` | Super admins only (2FA enforced) |
| `(tenant)` | `/[tenantSlug]/...` | Tenant members |
| ↳ admin areas | `/[tenantSlug]/employees`, `/attendance`, `/leave`, `/payroll`, `/settings`, `/reports` … | HR, payroll and admin roles |
| ↳ self-service | `/[tenantSlug]/me/...` | Every member who has an employee record |
| ↳ manager | `/[tenantSlug]/team/...` | Managers |
| kiosk | `/kiosk/[stationId]` | QR kiosk devices (device credential, not a user session) |
| API | `/api/auth/[...all]` (BetterAuth), `/api/mobile/v1/...`, `/api/webhooks/payments`, `/api/health` | See API_AND_SERVER_ACTIONS.md |

**Locale is not part of the URL.** The app is authenticated, so search-engine indexing doesn't matter. The locale comes from the user's preference (stored in their profile), then a cookie, then the tenant default (Arabic). The root layout sets `<html lang dir>`.

### 5.2 Request lifecycle (tenant routes)

```mermaid
sequenceDiagram
  participant B as Browser
  participant P as proxy.ts
  participant L as [tenantSlug]/layout
  participant C as getTenantContext()
  participant D as DAL function
  participant DB as Postgres (RLS)

  B->>P: GET /acme/employees (session cookie)
  P->>P: no session cookie? → redirect /login (cheap check only)
  P->>L: continue
  L->>C: resolve (React cache, once per request)
  C->>DB: session → user; membership for slug "acme" (RLS: app.user_id)
  C->>C: build context {userId, tenantId, membershipId, permissions+scopes, features, locale}
  C-->>L: context or notFound()/forbidden()
  L->>D: listEmployees(ctx, filters)
  D->>D: requirePermission(ctx, 'employee.view') + scope filter
  D->>DB: withTenant(ctx) → SET LOCAL app.tenant_id … ; SELECT … WHERE tenant_id = … AND scope
  DB-->>D: rows (RLS also filters)
  D-->>L: DTOs (no fields the user may not see)
```

- **`getTenantContext()`** is wrapped in React `cache()`, so it runs once per request. It returns `notFound()` when the slug doesn't exist **or** the user isn't a member, so outsiders can't tell whether a tenant exists. It returns `forbidden()` for a suspended membership or tenant.
- A **suspended tenant** gets a context limited to billing and export (PRD §3.3).
- Server Actions call the same `getTenantContext()`. **Each action re-authenticates and re-authorizes itself** (Next.js: an action is a public POST endpoint).

---

## 6. Multi-tenancy and isolation (D4, D5; ADR-0002, ADR-0003)

### 6.1 The four layers
| Layer | Mechanism | Protects against |
|---|---|---|
| 1. Context | The tenant comes from the URL slug **and** a membership check against the session. Never from the request body or headers. | Tenant IDs supplied by the browser |
| 2. DAL | Every DAL query includes `tenantId` and the scope filter. Raw Prisma is unreachable outside the DAL (lint rule). | Forgotten filters in UI code |
| 3. Database relations | Every tenant table has `UNIQUE (tenant_id, id)`, and every foreign key between tenant tables is **composite** `(tenant_id, x_id) → (tenant_id, id)` | A row in tenant A referencing a row in tenant B |
| 4. Row-level security | `ENABLE` + `FORCE ROW LEVEL SECURITY` on every tenant table, with policy `tenant_id = app.tenant_id` set per transaction. The application connects as a role **without** `BYPASSRLS`. | A DAL bug, or SQL injection that reaches the database |

### 6.2 Tenant transaction helper
```ts
// packages/database/src/tenant.ts (sketch)
export async function withTenant<T>(ctx: TenantScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${ctx.tenantId}, true),
                                set_config('app.user_id',   ${ctx.userId},   true)`;
    return fn(tx);
  }, { isolationLevel: 'ReadCommitted', timeout: 15_000 });
}
```
- `set_config(..., true)` is **local to the transaction**, so it works with Neon's PgBouncer pooler in transaction mode. The setting can't leak to the next request that reuses the connection.
- **Fail closed:** if no tenant is set, the policies compare against `NULL` and return no rows.
- An explicit helper, rather than a Prisma client extension: community reports warn that `$transaction` on an extended client may misbehave, and an explicit helper is easy to read and test.
- Operations that span tenants (platform dashboards, billing runs, purges, scheduler fan-out) use a separate **platform client** on a separate database role (§10.2). It can be imported only from `server/platform/**` and `worker/system/**`.

### 6.3 Subscription feature gating
The tenant context includes the effective **features and limits** (plan defaults plus overrides). The DAL calls `requireFeature(ctx, 'payroll')` and `checkLimit(ctx, 'activeEmployees')` before acting. The UI hides disabled modules using the same context. The server check is what enforces it.

As built in Phase 6: `loadEntitlements` reads the subscription's plan version with the tenant's overrides while the context is resolved. A module outside the plan is removed from the member's access, so `requirePermission` refuses it with `FEATURE_DISABLED`, even for owners. Limits are checked in the transaction that adds the thing being counted (admin users: `assertAdminCapacity`, which locks the tenant row).

---

## 7. Authentication and sessions (D6, D7, D8; ADR-0005)

### 7.1 BetterAuth responsibilities
- Identity only: `user`, `session`, `account`, `verification` and 2FA tables (the Prisma adapter).
- **Email and password**, with **Argon2id** through custom `hash`/`verify` functions (`@node-rs/argon2`). Phase 5 set **m = 64 MiB, t = 3, p = 1** (RFC 9106's second recommended setting, above the OWASP baseline of m = 19 MiB, t = 2). A hash takes about 111 ms on one core of the development machine, inside the 100–250 ms target; the parameters are re-measured on the production hosts in Phase 18. Each hash records its own parameters, so changing them never breaks existing passwords.
- **Email verification** and **password reset** with single-use **6-digit codes** that expire after 10 minutes and allow 3 attempts (D32).
- **Email only** for now (D31). One-time codes for verification, password reset and email-based two-factor are sent by email (D32). Phone sign-in and an SMS provider (D20) return later.
- **Two-factor (TOTP plus backup codes)**: mandatory for super admins; can be required per tenant role.
- **Expo plugin** for mobile sessions, stored in the device's secure storage.
- **Built-in rate limiting** with database storage, so the limits hold across instances. It covers the HTTP endpoints (`/api/auth`, later the mobile app). The web UI calls `auth.api` from Server Actions, which BetterAuth doesn't rate-limit, so those are limited by the app's own Postgres limiter (§16).
- Endpoints the product doesn't use are **disabled** (`DISABLED_PATHS` in `@dmhr/auth`): for example, passwordless sign-in by email code, which would bypass two-factor, and the link-based reset and verification flows.

### 7.2 Session policy
- Database-backed sessions in an HttpOnly, Secure, SameSite=Lax cookie.
- BetterAuth's session cookie cache is **off**, so revocations take effect on the next request. Membership and permissions are read from the database on every request anyway (§5.2).
- Idle timeout and absolute lifetime are configurable (defaults: 12 h idle, 30 days absolute; 8 h absolute for platform admins).
- Users can list and revoke their sessions. Deactivating a membership revokes that user's sessions in the tenant.

### 7.3 `proxy.ts`
Only cheap checks with no database access: redirect to `/login` when there's no session cookie, canonical host and HTTPS, and security headers (CSP with a nonce, HSTS, frame-ancestors none). **No authorization decisions happen here.** Next.js 16 recommends proxy only "as a last resort", and real authorization lives in the DAL.

### 7.4 Platform administrators
A `platform_admin` row marks a user as platform staff, with platform roles (super admin, support, billing). Platform routes check this record and require 2FA. **Support access** to a tenant follows the consent flow in MODULES.md §A. During an approved grant, the support user works through the **normal tenant path** with a temporary, read-only, audited membership.

---

## 8. Data access layer and mutations

### 8.1 DAL contract
Each DAL function:
1. accepts a `TenantContext` (never a raw `tenantId` from the client);
2. calls `requirePermission(ctx, code, target?)`, which checks the permission **and** that the target falls inside the user's scope;
3. calls `requireFeature` where relevant;
4. validates input with the shared Zod schema;
5. runs inside `withTenant`;
6. writes an **audit entry** in the same transaction for every mutation and for audited reads;
7. writes **outbox events** in the same transaction for side effects (notifications, recalculations, socket pushes);
8. returns **DTOs** that contain only fields the user may see (sensitive fields are dropped, not merely hidden).

### 8.2 Server Actions
Thin wrappers in `apps/web/src/app/**/actions.ts`: parse `FormData` or arguments, call the DAL, translate domain errors into an `ActionResult`. The conventions are in API_AND_SERVER_ACTIONS.md. Additional settings:
- `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` is pinned and the same on every instance (required for multi-instance self-hosting).
- `serverActions.bodySizeLimit` stays at the 1 MB default. Files never pass through actions; they upload straight to storage (§11).

### 8.3 Concurrency and idempotency
- **Optimistic concurrency:** editable aggregates carry a `version` integer. Updates include `WHERE version = :v`, and a conflict returns `CONFLICT` ("refresh and retry").
- **Balance-type invariants** (leave balances, loan schedules, employee-number sequences) use `SELECT … FOR UPDATE` on the owning row inside the transaction.
- **Critical mutations** (approving or locking payroll, approving a settlement, disbursing a loan) take an **idempotency key**, stored with its result for 24 h.

---

## 9. Caching policy (Cache Components; ADR-0009)

Next.js 16 has Cache Components turned on, with data dynamic by default. Cache keys and tags are stored **in plain text**.

| Data | Rule |
|---|---|
| Employee, payroll, attendance, leave, documents: anything scoped by permission | **Never** in `use cache` or `use cache: remote`. Always dynamic. |
| Per-user UI data (for example the unread count) | `use cache: private` is allowed (cached in the browser only) |
| Tenant reference data that is the same for every member (leave types, holiday calendar, company settings, feature flags) | Plain `use cache` is allowed **only** in an *unexported* function that takes `tenantId`, tagged `t:{tenantId}:{area}` and invalidated with `updateTag` in the same DAL mutation |
| Global reference data (plans, permission catalogue, presets) | `use cache` with tag `global:{area}` |
| Static marketing and auth page shells | Static / prerendered |

- **Never put personal data in cache keys or tags.** Use opaque IDs only.
- A lint rule flags `'use cache'` outside `server/cache/**`, so every use gets reviewed.

---

## 10. Data layer (details in DATABASE.md)

### 10.1 Prisma 7 setup (ADR-0004)
- `packages/database/prisma.config.ts`: the schema **folder**, migrations path, and the datasource URL (the *direct* connection for migrations). Environment variables are loaded explicitly (Prisma 7 no longer loads `.env` automatically).
- Generator `prisma-client` writes its output into the package (`src/generated/`). Runtime uses the **`@prisma/adapter-pg` driver adapter** over TCP to the **pooled** Neon endpoint. The servers are long-running containers, so a standard TCP pool fits better than an HTTP driver.
- The schema is split per domain: `prisma/schema.prisma` (generator and datasource) plus `prisma/models/*.prisma`.
- Objects Prisma can't express live in hand-edited migration SQL: RLS policies, triggers, exclusion constraints, partial unique indexes, grants. A test checks that they exist (TESTING.md §5).

### 10.2 Database roles and connections
| Role | Used by | Rights | Connection |
|---|---|---|---|
| `dmhr_owner` | Migrations only (CI/CD) | Owns the schema | **Direct** (unpooled) |
| `dmhr_app` | web, worker and realtime tenant work | DML on tenant tables under RLS (forced). `INSERT`/`SELECT` only on audit and ledger tables. No DDL. **No BYPASSRLS** | Pooled |
| `dmhr_platform` | Platform DAL, system jobs that span tenants | `BYPASSRLS`, limited to the tables those jobs need | Pooled |
| `dmhr_jobs` | pg-boss inside the worker | Its own `pgboss` schema only | **Direct** (queue internals may need session features the pooler doesn't offer) |

### 10.3 Neon configuration
- One project in region **aws-eu-central-1 (Frankfurt)** (D19). Branches: `main` (production), `staging`, plus short-lived CI branches (TESTING.md).
- The production compute is **always on** (scale-to-zero disabled), because the worker and realtime hold long-lived connections and a cold start would add latency. This has a cost impact (D19).
- Point-in-time recovery is set to the plan's maximum, and at least 7 days (PRD §12.5: RPO ≤ 15 min, RTO ≤ 4 h).

---

## 11. Files and documents (ADR-0011)

- A **private** bucket in the same region (D19). Server-side encryption and versioning on. No public access.
- Object keys look like `t/{tenantId}/{area}/{fileId}`. File names live in the database, never in the key.
- **Upload:** the DAL authorizes the request and creates a `file_object` in state `pending`, then returns a **pre-signed PUT** (5 min, content length and type fixed). The client uploads directly to storage and calls `confirmUpload`. The server checks the size and **magic bytes** (a ranged GET), sets the state to `active`, and links the file to its owner record. Uploads still pending after 24 h are cleaned up.
- **Download:** the DAL checks permission, writes an audit entry, and returns a **pre-signed GET** (≤ 5 min, `Content-Disposition: attachment`).
- Generated payslips and statements are written by the worker and become immutable once their payroll run or settlement is locked.

---

## 12. Background processing (ADR-0007)

```mermaid
flowchart LR
  DAL[DAL mutation] -->|same transaction| OUT[(outbox_event)]
  OUT -->|relay job polls| WK[worker]
  WK --> Q[(pg-boss queues)]
  Q --> H1[notify.email / push]
  Q --> H2[notify.realtime → NOTIFY]
  Q --> H3[payroll.calculate]
  Q --> H4[pdf.render / export.excel]
  CRON[pg-boss schedules] --> Q
```
- **Outbox pattern:** side effects are recorded in `outbox_event` in the same transaction as the business change. A relay moves them into pg-boss. This guarantees **no lost and no phantom notifications**.
- **Handlers are idempotent,** keyed by `eventId`, so retries are safe. Retries use exponential backoff. Exhausted jobs go to a dead-letter queue, with an alert.
- **Scheduled jobs:** daily leave accrual (per tenant time zone), document-expiry scan, probation and contract reminders, approval SLA escalation, attendance absence finalization, subscription dunning and trial expiry, retention purges, outbox cleanup.
- **Tenant jobs** carry a `tenantId` and run inside `withTenant`, using a **system actor** recorded in the audit log.
- **Payroll calculation** runs as a job per run, chunked per employee, with progress events. Results are written in batches inside transactions.

---

## 13. Realtime (ADR-0008)

- Socket.IO server. The handshake carries a **ticket**, not the session (Phase 5). The web app resolves the session and membership the normal way, then signs a 60-second ticket (HMAC-SHA256, `REALTIME_TICKET_SECRET`, `@dmhr/auth/ticket`) that names the user, tenant, membership and session. The realtime server only checks the signature and expiry. So it needs no access to identity tables, and the session cookie never leaves the web app's origin. A new ticket is fetched on every connection and reconnection.
- Rooms: `u:{userId}` and `u:{userId}:t:{tenantId}`, taken from the verified ticket. **Clients can't join rooms or send events;** anything they send is ignored.
- Revocation: when sessions are revoked or a membership is suspended, the worker publishes `session_revoked`. The server tells the affected sockets, then disconnects them. Pages refresh; a socket whose session is still valid reconnects with a fresh ticket.
- Event sources: the worker publishes through Postgres `NOTIFY` (channel `dmhr_realtime`) on a direct connection, and the realtime server, which `LISTEN`s as the app role on the direct host, relays to the rooms. `/health/ready` reports whether the listener is connected. Payloads carry **only IDs and counters**; clients fetch the details through the DAL.
- Scaling past one instance needs no adapter (Phase 17, D84): every instance `LISTEN`s and receives every event, and delivers it to the sockets it holds. Clients connect with WebSockets only (no long-polling), so the load balancer needs no sticky sessions.

---

## 14. Internationalization and RTL

- `packages/i18n` holds the ICU message catalogues (`ar`, `en`), used by **next-intl** (web) and **i18next** (mobile). A CI check fails when a key is missing in either language.
- Logical CSS only (`ms-`/`me-`/`ps-`/`pe-`/`start`/`end`). A lint rule flags physical direction classes such as `ml-`, `pl-` and `left-`.
- Dates are formatted with `Intl` (calendars `gregory` and `islamic-umalqura`) and the user's digit preference. Money is formatted in the business-logic layer with a currency code and locale.
- Bilingual data is stored as paired columns (`name_ar`, `name_en`) for reference entities. Free text stays in the language the user typed.
- PDFs come from HTML templates rendered by headless Chromium with an embedded Arabic font, which gives correct Arabic text shaping and RTL (ADR-0012).

---

## 15. Observability and operations

- **Errors:** Sentry (EU region, D89) in web, worker, realtime and mobile, on only when `SENTRY_DSN` is set. Personal data is scrubbed before sending: no user, cookies, headers, bodies, query strings, console breadcrumbs or mobile screenshots (§32).
- **Logs:** structured JSON to stdout with a request ID and `tenantId`. No personal data in logs.
- **Health:** `/api/health` (web and database), realtime `/health` and `/health/ready`, and `/api/health/ops` (token-protected: outbox lag, queue backlog, dead letters). The worker takes no traffic: its scheduled jobs are Sentry cron monitors.
- **Metrics and alerts:** Sentry issue alerts (errors), uptime monitors on the three health URLs, cron monitors on every scheduled job, Render's CPU and memory, and Neon's connection and storage graphs. Alerts by email (DEPLOYMENT.md §9).
- **Configuration:** each app validates its environment with Zod at boot. Secrets live in the platform's secret store, never in the repo.
- **Environments:** `local` (developer's Neon branch), `staging`, `production`. Migrations run in CI/CD with `prisma migrate deploy` using the owner role before the new version rolls out. Migrations must be backward compatible with the version still running (expand → migrate → contract).

---

## 16. Security controls

| Requirement (PRD §12.1) | Control |
|---|---|
| Password hashing | Argon2id (§7.1) |
| Session management | DB sessions, revocation, idle and absolute limits (§7.2) |
| Email verification and password reset | BetterAuth flows with single-use tokens |
| Role-based authorization | PERMISSIONS.md, enforced in the DAL |
| Tenant isolation | Four layers (§6) |
| Secure file access | Private bucket, short-lived signed URLs, audit (§11) |
| Input validation | Zod at every entry point (actions, API, jobs, sockets) |
| Rate limiting | BetterAuth limiter (auth HTTP endpoints) plus the app's own Postgres limiter for Server Actions and the mobile API: per IP, per email, per user, per member and per tenant (`RULES` in `apps/web/src/server/rate-limit.ts`; keys are hashed). The client address is the X-Forwarded-For entry `TRUSTED_PROXY_HOPS` from the right, so a client can't forge it from behind the proxy |
| Audit logging | Same-transaction audit entries; append-only grants (DATABASE.md §7) |
| CSRF | Next.js Origin check on Server Actions, SameSite cookies, Origin check on the mobile API skipped only for bearer tokens |
| Security headers | Pages (proxy): CSP with nonce, HSTS, X-Content-Type-Options, Referrer-Policy, frame-ancestors none. `/api` (next.config): the same without the nonce (`default-src 'none'`) |
| Malware | Every upload is scanned by ClamAV (clamd INSTREAM) before it becomes usable; infected files are discarded and audited; the scan fails closed (D81) |
| Secrets | Validated env vars, the platform secret store, rotation procedure in DEPLOYMENT.md (Phase 18) |
| Sensitive data exposure | DTOs drop sensitive fields; `server-only` on every server module; money gated by permission in the DAL. React's taint APIs are **not** used: Next enables them only on React's experimental channel (Phase 17 review) |
| Backup and recovery | Neon PITR, bucket versioning, quarterly restore drill |

---

## 17. Phase 2 decisions (approved 2026-12-08)

| ID | Decision | Recommendation | Alternatives |
|---|---|---|---|
| **D19** | **Data residency and region** (resolves PRD Q4). Neon has **no Middle East region**; the closest are Frankfurt and London. The Saudi data-protection law (PDPL) has no general localization requirement, but transfers abroad need safeguards (SDAIA standard contractual clauses or similar) and a transfer risk assessment. | **Neon aws-eu-central-1 (Frankfurt)** for the database, with app hosting and storage in the same region. Disclose it in the privacy notice. Sign SCCs or data-processing agreements with processors. Document a transfer risk assessment. Production compute always on. Keep to standard Postgres so a hosted-in-Saudi deployment remains possible for regulated customers later. | Hosting inside Saudi Arabia, which means leaving Neon: a change to the approved stack. |
| **D20** | **SMS provider**, needed for phone verification, phone OTP and phone password reset (D7) | A Saudi-licensed SMS provider with a registered sender ID, chosen in Phase 5 | No SMS: phone used only as a login identifier, with verification and reset by email or by HR. Weaker for employees without email. |
| **D21** | **Employee number uniqueness** | Unique **per tenant** (stricter than the PRD's per company). Each company's number format has its own prefix, and the number stays the same through transfers and rehires. | Unique per company only: a number could change after an inter-company transfer. |
| **D22** | **Additional test tooling** (not in D16) | fast-check (property tests), @axe-core/playwright (accessibility), jest-expo + React Native Testing Library (mobile; Vitest doesn't support React Native well), k6 (load tests, Phase 17) | Skip property-based and automated accessibility testing; manual checks only |

---

## 18. Phase 4 technical spikes (things to verify before building on them)

1. Prisma 7 + `adapter-pg` + interactive transactions + `set_config` through the Neon pooler.
2. `prisma migrate` with hand-written SQL objects (RLS policies, triggers, exclusion constraints, partial indexes): no drift churn.
3. Composite foreign keys that share `tenant_id` across several relations; referential actions.
4. BetterAuth on Prisma 7: Argon2id hash/verify, phone-number, two-factor and Expo plugins, database rate-limit storage.
5. pg-boss on Neon (direct connection, always-on compute).
6. Headless Chromium PDF in the worker image with Arabic fonts.
7. Expo in a pnpm monorepo.
8. Tailwind v4 (`@tailwindcss/turbopack` loader) with the shadcn/ui CLI.

If a spike fails, the fallback design goes back to the owner for approval before it is used.

### 18.1 Results (2026-12-08)

| # | Spike | Result | Where |
|---|---|---|---|
| 1 | `set_config` through the pooler | ✅ Passed on Neon (Postgres 18.7, Frankfurt) | `packages/database/spikes`: pooler host check, own-tenant visibility, fail-closed with no context, cross-tenant write rejected, 40 concurrent alternating-tenant transactions with no leaked setting |
| 2 | Migrations with custom SQL | ✅ Passed: no drift | Same suite: `migrate deploy`, then a drift check (`migrate diff --exit-code`). Covers a partial unique index, an exclusion constraint and an immutability trigger. |
| 3 | Composite FKs sharing `tenant_id` | ✅ Passed | Same suite: cross-tenant reference rejected, `Restrict` on delete |
| 4 | BetterAuth on Prisma 7 | ✅ Passed (6 tests) | `packages/auth/spikes`: Argon2id, UUIDv7 IDs, phone OTP, TOTP enrolment, database rate limit, Expo plugin |
| 5 | pg-boss on Neon | ✅ Passed, with `createSchema: false` (see 18.2) | `apps/worker/test/pgboss.integration.test.ts` |
| 6 | Chromium PDF with Arabic fonts | ✅ Passed, locally and inside the worker image (as the `node` user, 0.2–0.3 s per payslip) | `apps/worker/src/pdf`, `scripts/spike-pdf.ts` |
| 7 | Expo in the pnpm monorepo | ✅ Passed: `expo-doctor` 20/20; Metro bundles Android including `@dmhr/i18n` | `apps/mobile` |
| 8 | Tailwind v4 loader + shadcn CLI | ✅ Passed: tokens compile; the CLI writes components into `packages/ui` with RTL enabled | `packages/ui` |

The storage and email adapters were also checked against the local services:
- **Storage (RustFS):** a signed upload with the wrong type, a larger body or an expired URL is rejected.
- **Email (Mailpit):** delivery works, with the `Content-Language` header set.

### 18.2 Findings carried forward

- **Next.js 16**
  - With `cacheComponents`, a cookie-driven `<html lang dir>` needs `export const instant = false` in the root layout, which opts the app out of static-shell validation.
  - `next.config.ts` is compiled to CommonJS, so `@next/env` must be imported by name.
  - The standalone server does not run `next.config.ts`'s env loading. Production configuration therefore comes only from the platform environment.
  - Next copies any `.env` file the build loaded into the standalone output. The images exclude `.env*` from the build context and delete any copy after the build.
  - An error in the instrumentation hook is only logged and the server keeps listening, so `register()` exits explicitly when the environment is invalid.
  - The monorepo roots (`outputFileTracingRoot`, `turbopack.root`) are pinned, so the standalone layout is always `apps/web/server.js`.
- **Prisma 7.** Pinned to 7.10.1 (npm's `latest` tag points to an 8.0 release candidate).
  - Partial unique indexes need the `partialIndexes` preview feature.
  - An offline `migrate diff --from-empty` still needs a datasource URL; a placeholder works.
  - Generated clients are a turbo `generate` task that `build`, `typecheck` and `test` depend on, so CI does not rely on `postinstall`.
- **BetterAuth**
  - `user.email` is required. Phone-only logins (D7) need a placeholder email through the phone-number plugin's `getTempEmail`. This conflicts with the nullable email in DATABASE.md and is a **Phase 5 decision**.
  - The rate-limit `lastRequest` column must be `BigInt`.
  - `advanced.database.generateId: false` lets the database generate UUIDv7 keys.
- **PDF**
  - Rendering is correct: Arabic shaping, RTL, an IBAN that reads left to right, the minus sign before the digits, and the currency after the amount in Arabic.
  - Text extracted from Arabic PDFs has scrambled ligatures, which affects copy-paste and search but not the visual output.
  - PDFs are tagged (`tagged: true`).
  - Under tsx, `page.evaluate` must be given a string, not a function.
  - The worker image is about 1.3 GB, because of Chromium and its system libraries.
- **Tooling**
  - TypeScript is pinned to 6.0.3, the newest version typescript-eslint and eslint-config-next accept.
  - pnpm 12 runs dependency build scripts only when they are approved (`allowBuilds`). Pinned versions newer than its release-age window are listed in `minimumReleaseAgeExclude`.
- **Local storage.** RustFS must run in the same region the app signs for (`RUSTFS_REGION=eu-central-1`).
- **Neon**
  - Neon's console copies the pooled connection string by default. The bootstrap accepts it and connects to the direct host, which takes the same credentials. All generated URLs use `sslmode=verify-full`, because pg will weaken `require` to libpq semantics in its next major version.
  - pg-boss must run with `createSchema: false`. `CREATE SCHEMA IF NOT EXISTS` checks the database-level CREATE privilege before checking whether the schema exists, and `dmhr_jobs` deliberately lacks that privilege; the bootstrap creates the `pgboss` schema instead.
  - `withTenant` waits up to 5 s for a pooled connection (Prisma's default is 2 s) and keeps a transaction open for at most 15 s. From a developer machine the round trip to Frankfurt is about 85 ms. Production compute runs in the same region.
  - Neon's pooler keeps server connections open, so `DROP DATABASE … WITH (FORCE)` needs `pg_signal_backend`. The branch's default owner role has it; `dmhr_owner` does not and does not need it in production.

---

## 19. Phase 5 implementation decisions (approved 2026-12-08)

Technical choices made while building Phase 5. None changes the approved stack or the product scope.

| # | Decision | Why |
|---|---|---|
| 1 | **Realtime handshake by signed ticket** (ADR-0008 amendment): a 60-second HMAC ticket from a Server Action, instead of sending the session to the realtime server | The realtime server needs no identity tables, and the session cookie stays on the web origin |
| 2 | **Platform lookups** through `dmhr_platform` in `apps/web/src/server/platform/` (resolving a slug, listing a user's workspaces, previewing an invitation by token, the outbox relay). Lint rules keep other code from importing it | These reads happen before a tenant is known, so RLS can't scope them. The role is read-only on those tables |
| 3 | **Our own Postgres rate limiter** for Server Actions (§16), alongside BetterAuth's limiter | `auth.api` calls from actions skip BetterAuth's limiter |
| 4 | **Unused BetterAuth endpoints disabled** (`DISABLED_PATHS`) | Passwordless sign-in by email code would bypass two-factor. Link-based flows aren't used |
| 5 | **Code lifetimes:** one-time codes last 10 minutes with 3 attempts; invitations last 7 days | Common defaults; PRD sets no values |
| 6 | **Security notices by email:** a sign-in from a browser (user agent) not among the user's last 200 successful sign-ins, a password change, 2FA turned on or off, and a signup attempt with an address that already has an account | Part of the security notices in MODULES A; the device test is ours. It compares user agents only, so it's a notice, not a control |
| 7 | A signup's workspace starts as **`pending_verification`** and becomes `trialing` when the email is verified (D33) | Unverified signups don't start a trial or hold a slug as an active workspace |
| 8 | **Self and team grant rule** (PERMISSIONS §7.1) | Without it, an HR admin couldn't give a new hire the Employee role |
| 9 | **Queue names** `notify.email`, `notify.realtime` and `system.dead-letter`; the relay runs on an interval in the worker (API §7) | Smaller than the catalogue's `notify.inapp`: in-app rows are written in the same transaction as the change, so only delivery is queued |
| 10 | **`uqr`** (MIT, no dependencies) draws the authenticator QR code as SVG on the server | The TOTP secret never goes to a third-party QR service |
| 11 | The address waiting for a code (verification, reset) is kept in a **30-minute HttpOnly cookie**, never in the URL | Keeps email addresses out of URLs, logs and browser history |
| 12 | **`TRUSTED_PROXY_HOPS`** selects the client address in X-Forwarded-For (§16) | The leftmost entry is client-controlled and would let per-IP limits be bypassed |
| 13 | **No workflow-definition editor yet.** The engine, inbox and request views are built and tested; definitions are created in code until a module registers a subject type (leave, Phase 10) | An editor with no subject types to configure would be empty |

---

## 20. Phase 6 implementation decisions (approved 2026-12-08)

Technical choices made while building Phase 6 (SaaS administration and subscriptions). None changes the approved stack. Product decisions are D34–D40 in the PRD.

| # | Decision | Why |
|---|---|---|
| 1 | **Billing writes run on the platform role** in `@dmhr/billing`: document numbers, webhooks and the hourly billing run span tenants. The web app passes a tenant ID only from a resolved tenant context or a platform-admin check | Gapless numbering and webhooks can't be scoped by RLS to one tenant |
| 2 | **Provider calls happen after the commit** that records what is owed. A pending `payment` row carries the idempotency key, so a retry after a crash reuses it | A charge is never made for something not recorded, and never made twice |
| 3 | **Per-tenant serialisation** with `SELECT … FOR UPDATE` on the subscription row | Webhooks, the billing run and user actions can reach the same subscription at once |
| 4 | **Gapless numbers** from `document_counter` (`INV-000001`, `CRN-000001`) in the issuing transaction | ZATCA and VAT rules need unbroken sequences |
| 5 | **Issued invoices are immutable**, enforced by database triggers; a correction is a credit note | Tax documents can't change after issue |
| 6 | **Proration per employee:** unit price × remaining fraction of the period, rounded half-up to 2 places; VAT computed once on the subtotal | ZATCA requires line total = quantity × unit price (BR-KSA-…), and VAT on the total (BR-S-09) |
| 7 | **Billing periods are counted from the anchor date** (`anchor_at`), not from the previous period end | Short months never drift the renewal date |
| 8 | **Dunning:** retries 1, 3 and 5 days after the failure; suspended after 7 days. Periods missed during a suspension aren't billed | PRD §4 (grace period); our schedule |
| 9 | **ZATCA clearance outside the transaction:** the active signing unit's row is locked to assign the invoice counter and previous hash, the document is signed and stored, then sent. A transient failure resends the same signed XML; a rejection is kept in the hash chain and a retry signs a new document | The hash chain must stay unbroken, and network calls can't hold locks |
| 10 | **ZATCA secrets encrypted at rest** with AES-256-GCM (`BILLING_ENCRYPTION_KEY`), bound to the row and field as associated data | A database dump alone doesn't reveal the signing key |
| 11 | **PDFs only after clearance**, rendered by the worker with the cleared QR code, stored privately, downloaded through a 60-second signed link | The PDF must match the legal (cleared) document |
| 12 | **Test payment provider** with a hosted page at `/test-gateway/{ref}` and signed webhooks through the same path a real gateway would use (D34) | The whole flow is testable before a gateway is chosen |
| 13 | **Support access is a temporary membership** created when the owner approves, read-only (every tenant-scope `.view` permission; sensitive ones only when the owner opts in), ending at the grant's end or on revoke. Every page it opens writes `support.view` to the tenant's audit log | Uses the normal tenant path and its checks (§7.4) |
| 14 | **Platform console at `/platform`:** active `platform_admin` row and two-step sign-in, else 404 (no 2FA: sent to Account settings). Each action re-checks the platform permission; every change writes the append-only platform audit log | MODULES A; the console's existence isn't advertised |
| 15 | **Data export** as Excel (exceljs, D16) per dataset. Each dataset needs `tenant.data.export` and the permission guarding it in the app, is capped at 50,000 rows, and is audited. Formula-like cells are written as text | Q12 (export for 90 days after cancellation) without exposing more than the member can read |
| 16 | **Self-service, for the admin-users limit (D39), is the Employee role's permissions:** `self.*` and viewing the org chart | Otherwise every employee would count as an admin user. Approved 2026-12-08 as a clarification of D39 |
| 17 | **New packages:** `@dmhr/business-logic` (money, VAT, periods, proration, subscription state machine, dunning, entitlements; pure), `@dmhr/zatca`, `@dmhr/billing` | Keeps calculations pure and testable, and keeps platform-role code out of the apps |

---

## 21. Phase 7 implementation decisions (approved 2026-12-09)

Technical choices made while building Phase 7 (company and organization management, and the onboarding wizard). None changes the approved stack. Product decisions are D41–D44 in the PRD.

| # | Decision | Why |
|---|---|---|
| 1 | **Organization admin pages need a manage permission** for that area (`company.profile.manage`, `company.settings.manage`, `branch.manage`, `kiosk.manage`, `org.structure.manage`, `org.calendar.manage`). Without one, a member sees only the read-only org chart (`org.chart.view`) | Keeps the setup screens for admins; everyone else gets the chart |
| 2 | **Records are deactivated, never deleted.** Deactivating keeps history and references; reactivating checks plan limits again. Only holidays and scheduled settings versions can be deleted | Later modules (employees, payroll) refer to these records by ID |
| 3 | **The company is chosen by the URL** (`/organization/{companyId}/…`), not a stored "current company". Every read and write checks the company against the member's scope | Links can be shared, and a stale switcher can't send a write to the wrong company |
| 4 | **Scoped roles:** an assignment can cover the workspace, a company, a branch or a department. A department scope includes its sub-departments (recursive CTE). Departments belong to companies, so a branch scope covers branches and their kiosks only. The owner role is workspace-wide only. An invitation applies one scope to all its roles | MODULES C; the owner must always be able to reach everything |
| 5 | **Company settings are effective-dated versions** in four areas (general, payroll, attendance, leave). A company starts with one version per area dated `SETTINGS_EPOCH` (2000-01-01) holding the defaults. New versions start today or later; a version can be deleted only before it starts; one saved for the same date as a scheduled version replaces it. Areas follow plan features | ADR-0010; past calculations must stay reproducible |
| 6 | **Employee numbers:** per-company prefix (unique in the workspace), padding and next number. The allocator locks the company row (`FOR UPDATE`); after the first number is given out the format is fixed | D21; numbers never collide or repeat |
| 7 | **Geofences are entered as numbers** (latitude, longitude, radius 20–5,000 m, GPS allowance). No map component | A map needs a new dependency and a provider; out of scope for this phase |
| 8 | **QR station secrets** are random, sealed with AES-256-GCM under `DATA_ENCRYPTION_KEY`, bound to the row as associated data. Pairing a kiosk returns a `dmk_…` credential once; only its SHA-256 hash is stored. Deactivating a station or its branch unpairs the device | A database dump alone can't forge codes or pair a device |
| 9 | **The AES-GCM helpers moved to `@dmhr/auth/secret-box`**, shared by billing (`BILLING_ENCRYPTION_KEY`) and tenant data (`DATA_ENCRYPTION_KEY`). The two keys stay separate | One implementation, separate blast radius |
| 10 | **Logos (D44):** pending `file_object`, presigned PUT (5 min, size and type fixed), then confirm checks the stored size and magic bytes against the declared type; a mismatch deletes the file. Shown through a 5-minute presigned view link. Storage use counts pending uploads | §11; a file's type is proven, not trusted |
| 11 | **Daily files cleanup** (worker, 03:15 Riyadh time): uploads pending over 24 h are marked deleted; deleted files have their object removed and `purged_at` set. A deleted file still referenced is never purged and is reported. The row stays as the record | §11; idempotent and safe to re-run |
| 12 | **One default work calendar per company**, created with the company. Branches without their own calendar use it. The default can't be deactivated | Every working day has exactly one answer |
| 13 | **Saudi holiday presets (D43)** are computed per year: Founding Day (22 Feb), National Day (23 Sep), Eid al-Fitr (4 days from the day after 29 Ramadan) and Eid al-Adha (4 days from 9 Dhu al-Hijjah, the Day of Arafah) from the Umm al-Qura calendar (`Intl`, `islamic-umalqura`). HR edits dates before saving; Eid dates are marked as estimates; a preset already added is skipped | The official dates depend on moon sighting |
| 14 | **Onboarding (D42) reads progress from the data** (a company, branches, departments, holidays, other members or invitations) rather than storing it. Only "checklist hidden" is stored (`tenant.setup_dismissed_at`). Home redirects to `/setup` for owners and tenant-wide company admins while there is no company | No state to drift out of step with reality |
| 15 | **Branch usage counts only branches of active companies**; deactivating a company frees its branches from the plan limit | Matches what the customer can use |
| 16 | **Department rules:** moves are checked for cycles under a per-company lock; a department with active children, teams or positions can't be deactivated; a child can't be reactivated under an inactive parent | The tree stays valid under concurrent edits |
| 17 | **CI runs RustFS** (S3-compatible) as a service and creates the bucket with `pnpm storage:setup`, so logo tests and e2e run against real storage | §11 behaviour is tested, not mocked |

---

## 22. Phase 8 implementation decisions (approved 2026-12-09)

Technical choices made while building Phase 8 (employee and document management, Modules E and F, and the people-dependent parts of Phase 7). None changes the approved stack. Product decisions are D45–D48 in the PRD.

| # | Decision | Why |
|---|---|---|
| 1 | **Approvals follow MODULES O's subject list:** confirmation, probation extension, promotion, transfer, resignation and termination go through the workflow; each has its own subject type, so a tenant can give each its own flow. **Hire and rehire are applied directly** by holders of `employee.create` and `employee.lifecycle.manage` (they aren't MODULES O subjects, and an import creates hundreds of hires at once). A tenant without a definition gets a preset one the first time: the employee's manager (falling back to HR admins), then HR admins. The requester never approves their own request | D45; MODULES O |
| 2 | **One request waits at a time per employee** (a partial unique index on pending or approved events). A request is checked when it is made and again when it is approved, in the approver's transaction; if the records changed meanwhile, approval is refused with the reason | Two requests can't overlap; an approval can't apply something no longer valid |
| 3 | **Effective dating (ADR-0010):** each hire or rehire is an employment period (periods of a person can't overlap: a GiST exclusion constraint). Inside a period, employment records are contiguous with an **exclusive** end (`effective_to` = the next record's start; the UI shows the day before). A change may be backdated; a later change must be withdrawn first; two changes can't start on the same day. An approved change that hasn't started can be withdrawn | "Where did this person work on date X" has exactly one answer (MODULES E AC2) |
| 4 | **Status comes from the dates** (`statusOn` in `@dmhr/business-logic`): pre-boarding before the hire date, probation until its end, on notice from the notice date, exited after the exit date. It is stored for lists and filters and refreshed when a lifecycle event applies and by a **daily worker job (00:10 Riyadh)**. The worker's platform role may update only the status columns | No status edits by hand; lists stay fast |
| 5 | **Reporting lines:** the manager must be employed on the date and must not report to the employee at any level (recursive CTE as of that date). Changes take a per-tenant advisory lock, so two concurrent changes can't form a cycle | MODULES E; the workflow's manager resolver walks this chain |
| 6 | **The employees limit counts everyone hired and not exited, pre-boarding included**, checked under the tenant lock on hire, rehire and import | A future hire can't be used to exceed the plan |
| 7 | **Sensitive fields (PERMISSIONS §3):** identity numbers and bank accounts are in the response only with `employee.identity.view` or `employee.bank.view` for that employee. Every read they allow writes one `employee.sensitive_read` audit row naming the groups read; an employee reading their own doesn't. Managers with `team.employee.view` get a limited view of their reports (job details only) | MODULES E AC1: the field isn't sent, not hidden |
| 8 | **Identity numbers** are checked (national ID starts with 1, Iqama with 2, both with the Luhn check digit; IBANs are SA with the mod-97 check). Expiry can be entered as a Gregorian or an Umm al-Qura Hijri date; both are stored, and the Gregorian date drives reminders. An identity is mirrored as a document of its preset category, and so is a **fixed-term contract's end date** (the preset contract category; one document per employee follows renewals, and its expiry is cleared when the contract becomes open-ended or ends with an exit). Both appear on the expiry dashboard and get the category's reminders, also when created by the import | Saudi documents are often dated in Hijri; MODULES R "contract expiring" without a second reminder system |
| 9 | **Bank accounts are effective-dated** (exclusive end, like employment records); a new account ends the previous one the day before it starts | Payroll (Phase 11) pays to the account in effect on the pay date |
| 10 | **Documents (D47):** categories per tenant (the Saudi presets are copied at workspace creation), each with a sensitivity (normal, identity, confidential) and reminder offsets (preset 60, 30 and 7 days). Uploads use the logo flow (§11): a pending file, a presigned PUT, then a confirm that checks size and magic bytes (PDF, JPG, PNG, up to 20 MB). Each upload is a version; files are opened through 5-minute signed links. Deleting needs a reason and keeps the row | §11; MODULES F |
| 11 | **Document access:** `document.view` for the employee's or company's scope, plus `document.identity.view` or `document.confidential.view` for those categories. A document the reader may not see is absent from lists and answers `NOT_FOUND`. Employees see their own documents and upload only what HR requested (D46) | PERMISSIONS §3 |
| 12 | **Reminders (worker, 07:00 Riyadh):** for each document with an expiry, every offset whose day has come is written to `document_reminder_log`, whose unique key (document, expiry date, offset) makes each reminder **exactly once**, even if the job runs twice at the same time. Only the most urgent due reminder is sent, so a document added late doesn't send a burst. Recipients: HR who may see the document, the employee and their manager, in the app and by email (outbox). Probation reminders go 14 days before the end and on the last day, to HR who manage the lifecycle and the manager. Contract expiry is reminded through the mirrored document (#8): the contract category is confidential, so HR need `document.confidential.view` | MODULES F AC2; MODULES R |
| 13 | **Excel import (MODULES E AC3):** a bilingual `.xlsx` template (exceljs), up to 5 MB and 2,000 rows. Checking reads every row and reports every error by row and column without saving anything. Creating checks again and creates all rows in one transaction, or none | All-or-nothing; a file that changed since the check can't half-apply |
| 14 | **Self-service invitations (D46):** HR invites from the employee's record; accepting links the membership to the employee and gives the Employee role. If the person is already a member, the link is made at once | One account per person per workspace |
| 15 | **Organization heads (D41):** branch manager, department head and team lead must be employed in that company today. The workflow's department-head resolver walks up to the nearest head who isn't the employee. The people org chart is drawn for any date from the employment records | Approvals route to real people |
| 16 | **Another tenant's IDs read as missing:** a reference that isn't in the tenant (company, branch, department, manager, category, file) answers `NOT_FOUND`, as in Phase 7. One of the tenant's own records that is inactive or in another company is a field error on the form | MODULES AC-X1; no hint that an ID exists elsewhere |
| 17 | **Forms keep what was typed after an error.** React 19 resets a form after its action returns, so the Phase 8 forms submit through a transition with `preventDefault` (`ActionForm`). The Phase 7 organization forms still use plain form actions and clear on error | Users don't retype a long form because of one mistake |
| 18 | **Worker jobs are tested through the app's own data:** the web integration suite imports the worker's reminder and status functions and runs them as the platform role against tenants built with the DAL. Reminders run per tenant (`remindTenant`), so the test touches only its own tenant | The worker has no DAL to build realistic data |

---

## 23. Phase 9 implementation decisions (approved 2026-12-09)

Technical choices made while building Phase 9 (attendance and shifts, Modules G and H, with the kiosk QR and geofencing). None changes the approved stack. Product decisions are D49–D51 in the PRD.

| # | Decision | Why |
|---|---|---|
| 1 | **One attendance package for web and worker.** `@dmhr/attendance` holds the day planner (which shift, rest day or holiday applies to an employee on a date), the calculation engine that turns punches into a day, the hourly close and the QR tokens. The web DAL and the worker call the same code; the pure rules (shift shapes, grace, overtime) stay in `@dmhr/business-logic` | A day is calculated the same way whether a punch, an HR edit or the hourly job triggers it |
| 2 | **What applies on a date:** a one-day override, else the seasonal layer, else the base layer (fixed shift, weekly pattern or rotation from its anchor), then the work calendar (the employee's record, else the branch's, else the company default) for rest days and holidays. A shift with no version on that date counts as unscheduled. Each day stores the shift version it was calculated with, so a later version never changes the past (MODULES H) | MODULES H "past days keep the version" |
| 3 | **The work date is decided when the punch is made:** a check-out after midnight belongs to the night shift that started the day before, as long as that shift's day is still open. The server's clock decides the time; the device's is kept for reference | Night shifts (MODULES G AC) without guessing later |
| 4 | **A day is recalculated whenever something about it changes** (a punch, a void, a review, a correction, a schedule or shift change), in the same transaction, up to tomorrow. Bulk schedule changes recalculate after commit, one employee per transaction, up to 31 days back; older days are recalculated on request (`attendance.recalculate`, up to 62 days at a time). Days locked for payroll are skipped | The board is always current; a 500-person assignment doesn't hold one long transaction |
| 5 | **Hourly close job** (worker, minute 5 of every hour, Riyadh): days whose close time has passed (the shift end plus a margin) are marked closed, so missing punches now count as absent or incomplete. It looks back 7 days and runs one transaction per employee | The board shows "not in yet" during the day and "absent" after it |
| 6 | **Punches are append-only** (a trigger): a punch can only be voided (with a reason) or, if flagged, accepted. A flagged punch (outside the geofence under the FLAG policy, or a mock location) doesn't count until HR accepts it; rejecting voids it. Duplicates inside the company's window are answered as already recorded, not stored | CALCULATIONS §4.2; MODULES G AC2 |
| 7 | **Geofence:** the punch's distance to the nearest active geofence of the employee's branches (their own plus any extra branches HR allows), less the reported accuracy up to the fence's allowance. Outside it, the company setting decides: refuse with the distance, or record and flag | MODULES G "multiple branches"; honest about GPS error |
| 8 | **Kiosk QR (D49):** each station has a secret (encrypted at rest). Its display asks `GET /api/kiosk/token` with the paired device's credential (a bearer token, stored hashed) and gets `dmq1.<station>.<window>.<signature>`: an HMAC-SHA256 of the station and the time window, valid for the current and previous window (30 seconds by default). A scan is accepted once per station, employee and window (`qr_token_use` unique key). The `/kiosk` page is public; the credential, not a session, authorizes it. Scanning comes with the mobile app (Phase 15) | MODULES G AC3: a screenshot stops working within a minute; a token can't be replayed |
| 9 | **Web check-in (D49)** is off unless the company's attendance settings allow the `web` method. The browser's location is sent with the punch and checked against the same geofence; without a location the punch is refused where a geofence exists. `Permissions-Policy` now allows `geolocation=(self)` | The same rules as mobile, from the browser |
| 10 | **Schedules:** an assignment's range is carved out of what the employee had on the same layer (earlier ones are trimmed or split, keeping a rotation's anchor so the cycle carries on; ones inside are removed). An assignment that has started can be ended, not withdrawn. A rotation's days can't change once it is used. Bulk assignment targets chosen employees (up to 500) or everyone placed in a branch or department on the first day; each must work in the schedule's company | No overlaps (an exclusion constraint backs this up); history stays true |
| 11 | **Corrections (D51)** go through the workflow (manager, then HR, the lifecycle preset). On approval the day's counted punches are voided with the correction's reason and the requested ones are added (method `correction`), then the day is recalculated. One pending correction per day; a locked day can't be corrected (payroll adjustments are Phase 11). Evidence uses the document upload rules (PDF, JPG, PNG up to 20 MB); those involved in the request open it through a 5-minute signed link, audited | MODULES G "correction request" |
| 12 | **Overtime (D50, pay only):** each day with overtime gets one record per kind (workday, rest day, holiday). Without approval required, it is approved as calculated. With it, the employee or HR sends it through the workflow, or asks ahead of the day with a number of minutes; on approval the paid minutes are the calculated minutes, capped at the minutes asked for. Time off in lieu comes with leave (Phase 10) | CALCULATIONS §5.1 |
| 13 | **Who sees whose attendance:** `attendance.view`, `schedule.view` and `overtime.view` at the employee's position (scoped HR), the reporting line (`team.*`, read only) and the employee (`self.*`). Outside them the employee answers `NOT_FOUND`. Pages and navigation for the attendance and shifts modules also check that the plan includes them | PERMISSIONS §4.3, §6; MODULES A AC3 |

---

## 24. Phase 10 implementation decisions (approved 2026-12-10)

Technical choices made while building Phase 10 (leave, Module I, with time off in lieu of overtime). None changes the approved stack. Product decisions are D52–D55 in the PRD.

| # | Decision | Why |
|---|---|---|
| 1 | **One leave engine for web and worker.** `@dmhr/attendance/leave` holds the ledger postings, accrual, year end, the projected balance and the daily job; the pure rules (presets, entitlement by service, sick-pay tiers, day counting) stay in `@dmhr/business-logic`. Leave days are counted with the attendance day planner, so leave and attendance agree on what a working day is | One answer to "how many days" for the request, the balance and the attendance day |
| 2 | **Ledger plus balance row.** Every change is an append-only ledger entry (a trigger and the grants refuse UPDATE and DELETE). One balance row per employee, leave type and leave year holds the sum and the days held by pending requests; it is updated in the same transaction, after locking the rows `FOR UPDATE` in leave-year order. Each posting has an idempotency key (`accrual:…`, `usage:…`, `reversal:…`, `opening:…`, `toil:…`), so a retried job or request never posts twice. The daily job also checks every balance against its ledger and fixes drift under the same lock | CALCULATIONS §6.1; MODULES I AC3 (two requests can't together exceed the balance) |
| 3 | **Accrual is posted by the daily job** (worker, 00:20 Riyadh): monthly accrual for each complete month of the leave year (LV-01, LV-02), anniversary and up-front grants on their day. `accrued_through` records how far a year has been posted. Entitlement comes from the policy version and the step for completed years of service on the date; accrual starts at the later of the hire date and the policy assignment | Deterministic, re-runnable postings that match the golden cases exactly |
| 4 | **The leave year and the negative-balance allowance** come from the company's leave settings (Phase 7 settings, area `leave`): service year or calendar year, and whether and how far a balance may go below zero. Hourly leave never goes below zero | Settings already approved in Phase 7; no new configuration surface |
| 5 | **Year end** (daily job, once the year's accrual is complete and nothing is pending): unused days up to the policy's cap carry over (a carry-out entry in the old year and a carry-in in the new one); the rest expires or is paid out (encashment); carried days expire after the policy's months (LV-04). Then the old year is closed. A leaver's last year stays open for the final settlement (Phase 12) | CALCULATIONS §6.2; an auditable trail for every day moved |
| 6 | **Requests are checked under a lock on the employee:** the type is active in the company the employee works in on the first day; eligibility (gender, months of service, once per employment), the limits per request and per year, no overlap (also an exclusion constraint), the locked payroll days, the attachment, then the balance projected to the first day (D55): the balance, what will have accrued by then within the year, the carry-in from an open previous year, less what pending requests hold, down to the negative allowance. The days are held as pending; the balance is checked again on approval | MODULES I business rules; D55 |
| 7 | **Approval route:** the manager, then HR (the HR Admin role) when the request is longer than 5 days (a `skipIf` on the step). Without a manager the step falls back to HR, then to the account owners, never to the requester. On approval the usage is posted per leave year, the sick-pay percentages are fixed from approved days only (the rolling, service or calendar year of the type), and the attendance days are recalculated as leave | MODULES I; MODULES O; CALCULATIONS §6.3 |
| 8 | **Cancelling (D53):** the requester withdraws a pending request (the held days are released). Approved leave that hasn't started is cancelled through a `leave_cancellation` request approved by the manager (HR as fallback); it is refused if the leave starts before the decision. Leave that has started is cut short or cancelled by HR directly (`leave.request.onbehalf`), with a reason: the days not taken are reversed (into the current year when their year is closed) and attendance is recalculated | D53 |
| 9 | **Probation:** whole days of leave inside probation push its end back by as many days, recorded as an applied `probation_extension` employee event (source `leave`), so a cancellation takes it back. Marked VERIFY with the labour-law rule | Labour Law probation rules; uses the Phase 8 event history |
| 10 | **Time off in lieu (D52):** approved overtime with the time-off choice credits its minutes as hours to the company's active compensatory leave type, one for one, in the leave year of the approval date (an `overtime_credit` entry, linked from the overtime record). Without the leave module or a compensatory type, only pay can be chosen | D52 completes D50 |
| 11 | **Presets (D54)** are created for every company when it is created, and by the migration for companies that already exist: the twelve Saudi types (Iddah and emergency leave inactive) and the standard annual policy (21 days, 30 after 5 years) assigned to the whole company from that day. The migration also repeats three earlier backfills that had read nothing, because row-level security is forced on tenant tables even for their owner | D54; MODULES A onboarding (D42) |
| 12 | **Opening balances** are imported from Excel (employee number, leave type code, balance) as of a date: checked first (nothing saved), then posted all at once or not at all, each as an `opening` entry in the leave year of that date. Accrual continues from that date; a row is refused where accrual is already posted past it | MODULES I "opening-balance import" |
| 13 | **Who sees whose leave:** `leave.view` at the employee's position (scoped HR), the reporting line (`team.leave.view`, read only) and the employee (`self.leave.*`). The calendar also allows `leave.calendar.view`. Types and policies are read with `leave.view`, `leave.type.manage` or `leave.policy.manage` for the company. Outside them the employee or record answers `NOT_FOUND`. Pages, navigation and actions also need the `leave` module in the plan | PERMISSIONS §4.3, §6; MODULES A AC3 |
| 14 | **A latent Phase 9 grant is fixed:** the attendance engine deletes calculated days that no longer apply (after a schedule or leave change), but `dmhr_app` and `dmhr_platform` had no DELETE on `attendance_day`. The Phase 10 migration grants it; cutting leave short exposed it | Recalculation must be able to remove a day |

## 25. Phase 11 implementation decisions (approved 2026-12-11)

Technical choices made while building Phase 11 (payroll and loans, Modules J and K, with payslip PDFs). None changes the approved stack. Product decisions are D57–D60 in the PRD.

| # | Decision | Why |
|---|---|---|
| 1 | **The run engine lives in `@dmhr/attendance/payroll`**, beside the leave engine; the pure calculation stays in `@dmhr/business-logic`. No new package | Payroll reads attendance, overtime and leave through the same queries; one engine for the worker and the web app |
| 2 | **Calculation runs in the worker** from a `payroll.calculate` outbox event, in batches of 100 employees per transaction, with progress on the run's page. Each calculation inserts its rows under a new `calc_version`, so the previous one stays for comparison | Large runs don't block a request; nothing is overwritten |
| 3 | **Immutability is enforced in the database.** Triggers refuse changes to locked runs (only paid and reversed may follow), to the results of approved, locked or reversed runs, to payslips (only their PDF, publication and first view may be set, once each), to deducted installments (unless their run was reversed) and to the inputs of a closed month. Deletes aren't granted | MODULES J AC2: even SQL through the application's roles can't change a locked result |
| 4 | **Staleness by digest.** A run stores a digest of everything its calculation read. Salary, input and adjustment changes mark calculated runs stale at once; anything else (attendance closing, overtime, leave, settings) is caught by comparing the digest on submit, approval and lock | One rule covers every input, including ones changed by other modules |
| 5 | **Approval (D57):** the payroll officer submits; the workflow goes to the Finance Approver role, else HR Admin, else the account owners, never the submitter. Approval locks nothing: a `payroll.run.lock` holder locks. "Changes requested" sends the run back to calculated | D57 |
| 6 | **Locking** deducts the run's installments, applies its adjustments, settles repaid loans, freezes the month's attendance (regular runs), creates the payslips and publishes them on lock or on paid (the company's `payslipPublish` setting). A `payroll.payslips` outbox event renders the bilingual PDFs in the worker and stores them privately | MODULES J; the PDF is the only slow step |
| 7 | **Reversal (AC3)** is a run of its own, calculated, approved and locked like any other. Its lock reverses the original. Installments of a schedule version replaced since are moved into the active version, so none are lost. A new regular run replaces the reversed one. Reversal runs have no payslips | MODULES J AC3 |
| 8 | **Components aren't versioned.** A run snapshots the settings and social-insurance rules it used, and locked lines keep their labels and amounts | Locked results never depend on later edits |
| 9 | **Salaries (D58)** are dated records with a reason, set directly by `employee.salary.manage` holders and audited. A structure's percentage lines are computed by the server; dates must increase and the previous salary ends where the next one starts | D58 |
| 10 | **Adjustments** correct a locked month in an open one through the Finance route, and are applied by the run that locks the target month | MODULES J "adjustments" |
| 11 | **Loans (D59):** the manager, then the Finance Approver (HR as fallback). The cap is checked on request: the loan type blocks an installment above it, or requires the employee's signed consent as a private file. Schedules are versioned; changes (defer, settle early) go through the same route | D59; MODULES K AC2 |
| 12 | **Payroll reads are company scoped.** `payroll.view` and the other payroll permissions apply to whole companies. Employees see their own published payslips (without employer costs) and their loans. The payment export needs `payroll.export.payment` and `employee.bank.view`, escapes spreadsheet formulas and is audited | Payroll data is sensitive (PERMISSIONS §4.3) |
| 13 | **Reports (D60)** are per run for now: the register, component and SI totals, the previous month's comparison and the payment file. Cross-period reports come in Phase 16 | D60 |

## 26. Phase 12 implementation decisions (approved 2026-12-11)

Technical choices made while building Phase 12 (final settlement, Module L, with the statement PDF). None changes the approved stack. Product decisions are D61–D64 in the PRD.

| # | Decision | Why |
|---|---|---|
| 1 | **The award and notice rules are pure functions** in `@dmhr/business-logic/settlement` (service, exclusions, EOS, notice, encashment). The statement is assembled in `@dmhr/attendance/settlement`, which reuses the payroll engine for the unpaid salary | One calculation, tested by the golden cases; the salary line is a real payroll calculation |
| 2 | **Rule sets are data.** Each company gets the Saudi preset (read only; copy it to change it). Versions are dated today or later, so settlements already calculated keep their rules. One active set per company (partial unique index) | D12; MODULES L AC2 |
| 3 | **Unpaid salary (D61):** the months after the employee's last month in a closed regular run (approved, locked or paid), up to the last working day; with none, the last working day's month. Each month is calculated by the payroll engine without loan installments (the balance is its own line). Regular runs leave out employees whose non-reversed settlement pays that month; a settlement marks the company's open runs for those months stale | D61; nothing paid twice or missed |
| 4 | **Leave encashment:** the annual leave balance at the last working day (posted, plus accrual not yet posted, plus carry-in), × the encashment base ÷ 30. A negative balance gives a deduction | CALCULATIONS §6.4 (LV-05) |
| 5 | **Notice (D63):** unserved days (from notice given to the last working day, against 30 days for the employee and 60 for the employer, from the rule set) × the full monthly wage ÷ 30, to the employee on termination and by the employee on resignation | D63 |
| 6 | **Lines.** Calculated lines are written again on each recalculation; an override (with a reason, audited) is carried over by kind, and entering the calculated amount removes it. Manual earnings and deductions are kept. A CHECK keeps an overridden amount with its reason, and manual lines with a description and the right sign | MODULES L "every line can be overridden with a reason" |
| 7 | **Approval (D62):** the payroll officer submits; the Finance Approver (else HR Admin, else the account owners) approves, never the submitter. Changes requested or rejection returns it to calculated. A `settlement.calculate` holder locks; locking queues the bilingual statement PDF (worker, `settlement.statement`) | D62 |
| 8 | **Immutability in the database.** Triggers refuse changes to the lines of an approved, locked, paid or reversed settlement and to a locked settlement (only paid or reversed may follow, and the statement file is set once). Deletes are refused | MODULES L AC2: even SQL can't change a locked statement |
| 9 | **Paid** records the payment date and reference, settles the loan installments it recovered (a repayment `settlement:<id>`), applies the payroll adjustments it paid and locks the attendance days of the months it paid | The effects happen when the money moves, not on approval |
| 10 | **Reversal** is for a locked settlement that isn't paid: it is marked reversed with a reason, its months go back to the regular runs, and the employee can be settled again. A paid settlement is corrected through an off-cycle payroll run | No negative statements; the paid record stays as it was |
| 11 | **Exited employees** keep `self.payslip.view` only (their payslips and settlement statement) for the company's `exitedAccessDays` after the exit date (preset 90, payroll settings), then nothing. This is applied when the request context is built | MODULES L "self-service access for former employees" |
| 12 | **Provision and liability:** the award if the employee left today (termination and resignation) on the employee's Pay tab, and the accrued liability by company and department, by the active rules | MODULES L reports |

## 27. Phase 13 implementation decisions (approved 2026-12-12)

Technical choices made while building Phase 13 (employee and manager portals, Modules M and N). None changes the approved stack. Product decisions are D65–D68 in the PRD.

| # | Decision | Why |
|---|---|---|
| 1 | **The dashboards are on the tenant home page.** Employees see their requests, attendance today, leave balances, latest payslip, expiring documents and announcements; managers also get a team card. `/me` stays the profile, with a new Requests tab | The home page was kept for Phase 13; one place to start |
| 2 | **Profile changes (D65) are employee events** of type `profile_change` (contact details, emergency contacts or dependants), approved by HR through the workflow and applied on approval. One pending change per employee and kind (partial unique index). Dependants keep their IDs and identity numbers; dependants left out are removed | Reuses the employee-event approval route and history |
| 3 | **HR requests (D66)** have types per company: the presets (salary certificate, experience letter, general request) are seeded with the company, and HR can add types with a simple form (text, long text, date, number, choice from a list). Requests go to the HR Admin role; if a type needs a response file, approval leaves it approved until HR uploads the file, which fulfils it and notifies the employee | D66 |
| 4 | **Announcements** go to the whole tenant, or to companies, branches, departments or roles, from a publish time, optionally until an expiry date, optionally asking for acknowledgement. Managers can only aim inside their reach; tenant and role audiences need a tenant-wide grant. The worker (`engagement.announcements`, every minute) notifies the audience once when an announcement comes due | Notification goes out at publish time, not on save |
| 5 | **The team view (Module N) uses the reporting line only**, even for HR users with wider grants: attendance today, leave today and in the next 14 days, probation endings and expiring documents (normal sensitivity only) in the next 30 days | MODULES N AC: a manager sees only their reports |
| 6 | **Team report (D68):** per member, the days present, late and absent, overtime hours and leave taken by type in a range of up to 92 days, on screen and as Excel (formulas escaped, audited) | D68 |
| 7 | **Bulk approve (D67)** takes the member's open tasks for leave, attendance corrections and overtime and approves each through the normal decision, one by one; each failure is reported with its reason. Rejecting stays one at a time with a reason | D67 |
| 8 | **The worker reads the audience** with the shared matcher from `@dmhr/validation` (added to the worker's workspace dependencies, an internal package) | One audience rule for the web and the worker |

---

## 28. Phase 14 implementation decisions (approved 2026-12-12)

Technical choices made while building Phase 14 (advanced approvals and notifications, Modules O and P). None changes the approved stack. Product decisions are D69–D72 in the PRD.

| # | Decision | Why |
|---|---|---|
| 1 | **One engine module for the web and the worker.** Delegation, reminders and escalation live in `@dmhr/workflows/db`, which takes a transaction: the web passes its RLS transaction, the worker its platform client. Every query names the tenant | Delegation applies in the request (a delegation starting today) and in the worker (one starting later); one copy of the rules |
| 2 | **Delegation (D69) is applied when a task is assigned.** A new task for the approver goes to the delegate (one hop, never to the requester), recorded in `delegated_from`. When a delegation starts, the approver's open tasks it covers move to the delegate with a `delegate` action. A decision by the delegate records the approver as `on_behalf_of`. Sensitive request types (payroll runs and adjustments, loans, settlements) only go to a delegate who holds the matching view permission; naming one for a delegate who doesn't is refused | MODULES O AC3; D69 |
| 3 | **Who may delegate.** A member with `self.delegation.manage` sets their own; a holder of `workflow.admin` sets anyone's, their own included (HR admins hold it but not the self permission) | D69 |
| 4 | **SLA timing (D70).** A task gets `due_at` from the step's SLA hours and `escalates_at` one SLA later. The worker job `workflow.sla` (every 5 minutes) applies delegations whose day has come, reminds the approver once after `due_at` (`reminded_at`), and escalates after `escalates_at`: the old task becomes `expired`, the new one goes to the approver's manager, then the step's fallback role (preset HR Admin), then the account owners, with `escalation_level` + 1 and a fresh SLA. Both people are notified; the history shows an `escalate` action. Each item is its own transaction; suspended tenants are skipped | D70 |
| 5 | **The workflow designer** lists the flows per request type and edits one with a rules builder (attribute, operator, value; all or any) and a steps editor (resolver, mode, SLA, skip rule, fallback role). Saving publishes a new version; running requests keep theirs. A request type always keeps one active flow without a company or condition (refused otherwise, under an advisory lock). Only the 17 request types the product knows can be saved from the designer | MODULES O: "a change applies to new instances only" |
| 6 | **Delivery (D71, D72).** The outbox event `notification.created` now goes to `notify.deliver`, which sends the realtime signal, then email and push in the member's language, as their preferences say. One `notification_delivery` row per destination (unique), so a retried job never sends twice; a failed email throws and pg-boss retries with backoff. Push goes through the Expo Push HTTP API with `fetch` (no SDK); receipts are checked every 15 minutes, and `DeviceNotRegistered` disables the device. Document-expiry and probation emails keep their own jobs but check the email preference | MODULES P AC; no new packages |
| 7 | **Preferences** cover email and push per category; in-app notifications are always kept. Defaults follow the MODULES P matrix; security email can't be turned off. A row is stored only once a member changes a choice | D71 |
| 8 | **The worker role** reads workflow instances, definitions, delegations and preferences; inserts tasks and actions; may set only task status and timing columns, a delegation's `applied_at`, and a device's `disabled_at`. It has UPDATE on `workflow_instance.updated_at` only so it can lock the instance row (`FOR UPDATE` needs an UPDATE grant) | Least privilege |

---

## 29. Phase 15 implementation decisions (approved 2026-12-12)

Technical choices made while building Phase 15 (the mobile app and its API). None changes the approved stack. Product decisions are D73–D76 in the PRD.

| # | Decision | Why |
|---|---|---|
| 1 | **One app, screens by permission (D74).** `apps/mobile` is one Expo Router app, "Dm HR" (`com.dmhr.app`). `GET /context` returns `can` flags computed from the member's permissions and the plan's modules; tabs and links follow them. The server still checks every request | D74 |
| 2 | **The mobile API is a route table over the DAL.** One catch-all route handler matches method and path, then calls the DAL function the web uses. The tenant context is resolved from the slug through the member's own membership (never an ID from the app); suspended workspaces answer 403, another workspace's slug 404 | API §5.2; the web's rules apply unchanged |
| 3 | **Request forgery.** The app sends the session cookie itself with `credentials: omit` and the header `x-dmhr-client: mobile`; the API refuses requests without the header. A browser can't add that header to a cross-site request without a CORS preflight, which the API doesn't answer | Cookie sessions without a CSRF token |
| 4 | **Phone sessions (D75).** BetterAuth's Expo plugin and client keep the cookie in SecureStore. A sign-in from the app (the `expo-origin` header matches `dmhr://`, or `exp://` in development) gets a 30-day session at creation, so the web's 12-hour idle limit doesn't apply; the 30-day limit is absolute. Phone sessions appear in the web's session list and can be revoked there. Face ID or fingerprint is optional, local to the phone, and asked again after 5 minutes in the background | D75 |
| 5 | **Limits.** 120 requests a minute per user on the mobile API; BetterAuth's own limits on sign-in, two-step and reset endpoints; JSON bodies up to 64 KB | ARCHITECTURE §7.1 |
| 6 | **Push devices.** A token is unique per user, not globally. The worker sends to a token only for the user who registered it most recently, so a phone that changes hands stops getting the previous user's notifications without one user deleting another's row (RLS keeps rows to their owner). Signing out deletes the phone's registration. The app registers only on a real device with permission and an EAS project | D72; privacy |
| 7 | **Attachments** use the web's flow: ask for a pre-signed link, PUT the file from the phone, send the file ID with the request; the server checks the bytes. The app adds upload routes for leave attachments, correction evidence and loan consent, and uploads requested documents as a new version | D47; sick leave needs a certificate |
| 8 | **Translations** come from `packages/i18n`, as on the web. ICU formatting moved into `@dmhr/i18n` (`formatMessage`), shared by email, push and the app. Arabic is the default unless the phone's first language is English. The layout direction follows the language at once; native controls follow from the next launch | D23; one catalogue |
| 9 | **Online only.** No offline queue: an offline banner, disabled buttons, and nothing sent (DESIGN_SYSTEM §7.6) | MODULES: no offline mode in v1 |
| 10 | **Files open through the phone.** Payslips and documents are downloaded from their short-lived link to the app's cache and opened with the system viewer and share sheet | D45 |
| 11 | **Dates are typed** as `YYYY-MM-DD` with a hint, because no date-picker module is in the approved set (D73). The server validates every date | D73 |
| 12 | **Builds (D76).** `eas.json` has `preview` (internal APK) and `production` profiles. The web address is `EXPO_PUBLIC_API_URL`, set per EAS environment and checked with Zod in `src/lib/env.ts`. The owner runs `eas build` and `eas submit` (SETUP.md §8) | D76 |

---

## 30. Phase 16 implementation decisions (approved 2026-12-13)

Technical choices made while building Phase 16 (reports and analytics). None changes the approved stack; Recharts was approved in D16. Product decisions are D77–D80 in the PRD.

| # | Decision | Why |
|---|---|---|
| 1 | **One reports package.** `packages/reports` holds the catalogue (33 reports in the nine MODULES Q areas), the SQL, the D77 formulas, the Excel and PDF builders and the dashboard. Every query takes a transaction and the tenant ID explicitly, so the web and the worker run the same code | One definition per report; the export matches the screen |
| 2 | **Rows follow the report permission's scope.** A report's rows are limited to where the member's report permission reaches (company, branch, department with sub-departments), and then to the filters; a filter never widens it. Employees are placed by their position on the report's end date; attendance by the branch where the day was worked; payroll by the branch and department the run recorded | PERMISSIONS §2 "Lists"; MODULES Q AC (a branch-scoped export holds only that branch) |
| 3 | **Money (D78).** Without `report.payroll.view` (and the payroll module) money columns are left out; with it, money on rows outside its reach is blank. Payroll, settlement and provision reports need it outright; loan reports need `report.loan.view`. The dashboard's payroll cost counts only rows inside both reaches. Payroll and loan report views and money on screen are audited (`report.viewed`) | D78; PERMISSIONS §3 |
| 4 | **Sensitive columns.** Identity and confidential documents, and iqama or passport expiry, appear only where `document.identity.view`, `document.confidential.view` or `employee.identity.view` reach; document numbers are never shown. The payment export shows the IBAN only where `employee.bank.view` reaches, otherwise its last four characters | PERMISSIONS §3 |
| 5 | **Exports run as the member (D79).** `startReportExport` checks `report.export` and the report, stores the request in `report_export` and the outbox. The worker's `export.build` job uses the app role (`DATABASE_URL_APP`) with the tenant and the member's user set, so row-level security applies; it loads the member's access again from their roles (`loadAccess`, now in `@dmhr/workflows/db` and used by the web too) and refuses an inactive member, a support session or a suspended workspace. The file goes to private storage (`exports` area), is ready for 7 days and the member is notified (category `reports`, in-app and push). Downloads are the member's own only, through a 5-minute signed link, audited. An hourly job expires old exports and marks their files deleted; the daily files cleanup removes them | D79; the worker never widens access |
| 6 | **Limits.** 50,000 rows per report (the screen says when a report is cut and the export holds the same rows); 100 rows per screen page; ranges up to three years; five exports waiting or building per member. Support sessions can view reports but not export | D79; a file outlives a support session |
| 7 | **Excel and PDF.** Excel: a title block with the filters and time, frozen headers, numbers as numbers (money `#,##0.00`), dates as dates, text that starts like a formula kept as text, right-to-left sheets in Arabic. PDF: landscape A4 through the worker's Chromium renderer with the inlined fonts, headers repeated on every page, Arabic right to left | MODULES Q; the data export's formula-injection rule |
| 8 | **Dashboard (D80).** Computed live for the 12 months ending this month: headcount and the Saudi ratio per month end, attendance rate, approved overtime hours, approved leave days and payroll cost (final runs whose period ends in the month). Six Recharts charts with one y-axis each, at most two series, the time axis left to right in Arabic, and a table view with every figure | DESIGN_SYSTEM §2.3; D80 |
| 9 | **Labels in two languages in code.** Report titles, column names and value labels live with the report definitions as Arabic and English pairs (as the data export does), so the worker's files and the pages use the same words; the page chrome is in the message catalogue | One source for each report's words |

---

## 31. Phase 17 implementation decisions (approved 2026-12-13)

Technical choices made in Phase 17 (testing, security and optimization). None changes the approved stack and no package was added; ClamAV runs as a container beside the app (D81). Product decisions are D81–D85 in the PRD; the review itself is in SECURITY_REVIEW.md.

| # | Decision | Why |
|---|---|---|
| 1 | **Scan at confirmation, synchronously (D81).** Step 2 of an upload (`verifyPendingFile`, and the company logo's own confirmation) streams the object from storage to clamd with `INSTREAM`, after the size and magic-byte checks and before the caller activates the file. A small client in `@dmhr/storage` speaks clamd's protocol over TCP (`CLAMAV_URL`, `tcp://host:3310`). Infected: the file row is marked deleted, the object removed, `file.malware_rejected` audited with the signature, and the member sees `errors.files.malware`. Scanner down or timed out: `errors.files.scanUnavailable`, and the file stays pending so confirming again works | Uploads are capped at 20 MB (under clamd's 25 MB stream limit), which clamd scans in a second or two, so a pending/quarantine state and a background job would add states and screens without need. No file is ever usable unscanned |
| 2 | **`CLAMAV_URL` is required in production.** Development and tests may leave it unset (scanning off, with a warning in the log); `"off"` in production must be written on purpose. docker-compose and CI run `clamav/clamav:1.4`; CI's storage suite scans the EICAR test file through it | Fail closed in production without making every developer run ClamAV |
| 3 | **Payroll results stored per batch.** `storeResults` and `storeReversal` write a batch's employees with one `createMany` and all their lines with another (IDs made in the app), instead of two inserts per employee | 1,000 employees took 2,000 sequential round trips; now 20. The NFR 12.4 test calculates 1,000 employees well inside 60 s even from a laptop far from the database |
| 4 | **Six indexes** (migration `20261216000000_phase17_indexes`): `emergency_contact` and `dependant` by employee, `payroll_run_employee` and `payslip` by employee, `loan_installment` and `loan_repayment` by loan | A review of every foreign key without a covering index (108) against the queries the pages and jobs run. Only lookups that happen per page view or per run got one; the rest are reference data whose parents are rarely changed, where an index would only slow writes |
| 5 | **Per-tenant limit on the mobile API.** `mobileApiPerTenant`: 20,000 requests a minute per tenant, on top of 120 per user, counted on the tenant the server resolved | PRD §12.1 asks for per-tenant API limits; the figure leaves room for D82's morning burst |
| 6 | **Headers on `/api`.** The proxy skips `/api`, so next.config adds `nosniff`, `Referrer-Policy`, `X-Frame-Options`, a `default-src 'none'` CSP and (in production) HSTS to those responses | They returned JSON without the page headers |
| 7 | **No Socket.IO adapter (D84).** Every realtime instance `LISTEN`s on `dmhr_realtime` and delivers to its own sockets; clients connect with WebSockets only, so no sticky sessions are needed | Adding instances needs no new component |
| 8 | **Load tests in `load/` (k6, D22, D82).** `pages.js` (standard and list pages) and `mobile-burst.js` (open the app, check today, punch), with p95 < 500 ms and < 1% errors as thresholds; they run against staging. The payroll target is an integration test (`performance.integration.test.ts`): one hire copied to 1,000 by SQL, then the engine as the worker runs it | A laptop far from the database can't measure page latency meaningfully; staging next to the database can |
| 9 | **Tenant purge (D85).** Migration `20261217000000_tenant_purge`: `purge_tenant(tenant)` (SECURITY DEFINER, owned by the schema owner, EXECUTE for the platform role only) checks the tenant is `cancelled` and past `purge_after`, deletes the non-payroll audit entries, then every other tenant table except the kept ones in foreign-key order worked out from the catalogue (children first; a cycle is broken by clearing a nullable reference), and marks the tenant `purged`. The immutability guards (locked payroll, ledgers, attendance, settlements, versions) let rows go only when `dmhr_purging(tenant)` holds: the function's transaction setting **and** the schema owner as current user, so the app role can't borrow it. `tenant_membership` and `outbox_event` get an owner-only `tenant_purge` policy, since no other policy lets anyone delete there. The worker's daily `tenants.purge` (03:45 Riyadh, 5 tenants a run) deletes the tenant's stored files first (all under `t/<tenant>/` except invoice PDFs), then runs the function with a platform audit entry in one transaction; a failure leaves the tenant cancelled for the next run | Rows that other rules make undeletable must still go at the end of the retention window, without weakening those rules for the app. New tenant tables are covered automatically; the integration test counts every tenant table after a purge |

---

## 32. Phase 18 implementation decisions (approved 2026-12-13)

Technical choices made in Phase 18 (production deployment). Added packages, approved with D88 and D89: `@sentry/nextjs`, `@sentry/node` and `@sentry/react-native` (Sentry is in D16). Product decisions are D86–D89 in the PRD; the runbooks are in DEPLOYMENT.md.

| # | Decision | Why |
|---|---|---|
| 1 | **Moyasar Form on our page, not a hosted checkout (D88).** Moyasar's hosted checkout documents no way to save a card. `MoyasarPaymentProvider.createCheckout` returns `/pay/moyasar/<checkout>`, which loads Moyasar Form 1.15.0 for a 100-halala payment with `save_card`, `metadata.checkout` and mada, Visa and Mastercard. The card goes from the browser to Moyasar only. The CSP admits `cdn.moyasar.com` and `api.moyasar.com` on that path alone | The only Moyasar flow that returns a reusable token. Keeping the card form on Moyasar's script and origin keeps Dm HR out of card data |
| 2 | **A webhook is a hint; the API is the truth.** Moyasar signs nothing: the body carries a shared `secret_token`. It is compared in constant time with `PAYMENT_WEBHOOK_SECRET`, `live` must match the key mode, and then the payment is fetched again with the secret key. It must be 100 halalas in SAR, carry this checkout's metadata, and be paid with an active token. Only then is the card saved and the 1.00 SAR voided (refunded if it has already settled). `secret_token` is removed before the event is stored | A leaked secret or a forged body can't complete a checkout or plant a card |
| 3 | **The return page applies the same event.** When the payer comes back to `/pay/moyasar/<checkout>/done/<return>?id=<payment>`, the server runs the same check and applies it through `BillingService.applyProviderEvent` with the same event ID (`moyasar:payment:<id>`). Whichever of the return and the webhook arrives second is a no-op. The return address is in the path, so Moyasar's own `?id=` can't clash with it | The subscription starts when the payer returns, without waiting for the webhook, and is still applied if the payer closes the tab |
| 4 | **`parseWebhook` is async.** Verifying a Moyasar event needs API calls. The interface gains an `ignored` event (renewal charges, failed card attempts, our own voids), which is recorded and acknowledged | The test provider only gained `async` |
| 5 | **Charges are idempotent through `given_id`.** The payment row's UUID (or a UUID hashed from the key) is Moyasar's `given_id`. A retry that gets `used_given_id` reads the first result back. Outages throw, so the payment stays pending and is retried with the same ID. A 4xx is a failure with Moyasar's error type. `initiated` (3-D Secure demanded off-session) is a failure, `3ds_required`. Moyasar has no refund idempotency, so a refund reads the payment first and treats an already-refunded amount as done | No double charge or double refund on retries |
| 6 | **Sentry without personal data (D89).** Browser, server, worker, realtime and mobile all use `dataCollection` with user info, cookies, headers, bodies and query strings off. `beforeSend` removes the user and request again, and console and input breadcrumbs are dropped. Errors only: `tracesSampleRate: 0`, no replay. On mobile, screenshots and the view hierarchy are off, since screens show salaries | Error reports must never be a copy of tenant data |
| 7 | **One image for every environment.** The browser's DSN comes from a `<meta>` tag the root layout renders from `SENTRY_DSN`, not from a build-time variable. The browser sends through `/api/monitoring` (Sentry's own tunnel handler, this DSN only), so the CSP is unchanged. Source maps upload during the build only when `SENTRY_AUTH_TOKEN` is set, and are deleted after upload | Staging and production run the same image. Ad blockers don't hide errors |
| 8 | **Cron monitors without touching the jobs.** The worker wraps `boss.schedule` and `boss.work` at startup: every scheduled queue becomes the monitor `worker-<queue>` with its crontab, in Riyadh time with a 5-minute margin. A missed or failed run raises an alert. Every job error is captured with its queue tag and rethrown for pg-boss to retry. `log("error")` also goes to Sentry | The 14 schedules are declared in 9 modules, and a new one is monitored automatically |
| 9 | **`/api/health/ops` reads counters, not jobs.** At startup the worker (as `dmhr_jobs`, the owner of pg-boss's tables) grants `dmhr_platform` USAGE on the `pgboss` schema and SELECT on six counter columns of `pgboss.queue`. The endpoint, behind `OPS_HEALTH_TOKEN` (a bearer header or `?key=`), returns 503 with problem codes when an outbox event has waited more than 5 minutes, more than 1,000 jobs are ready, a ready job is older than 15 minutes, or a dead letter exists | Sentry uptime monitors alert on non-2xx. The worker has no inbound port on Render. Column-level grants keep job payloads unreadable |
| 10 | **Migrations before deploys, from GitHub.** `deploy.yml` (manual, `production` environment, only for a `main` commit whose CI passed) runs `prisma migrate deploy` with the owner URL, then calls the Render deploy hooks for worker, realtime and web, then waits for health. Render's auto-deploy is off. The owner URL is a GitHub environment secret and is in no running service | New code never meets an old schema, and runtime services never hold DDL rights |
| 11 | **Restore drill as a script.** `pnpm --filter @dmhr/database restore-drill --at <time>` branches production at a past moment through the Neon API (read-only compute). It checks the migrations and the platform tables as the production roles, prints a report and deletes the branch | Proves the restore path (Neon point-in-time) end to end without touching production |
| 12 | **S3 set up from versioned JSON.** `infra/aws/` holds the lifecycle rule (noncurrent versions expire after 35 days; incomplete uploads after 1 day), the CORS rule (the app origin; PUT, GET and HEAD), a bucket policy that denies non-TLS access, and the app user's IAM policy (Get, Put and DeleteObject, and ListBucket for the purge) | Reviewable, repeatable setup. 35 days covers the backup window, and a purged tenant's files are really gone after it |

---

## 33. Architecture decision records

| ADR | Title |
|---|---|
| [0001](adr/0001-monorepo-pnpm-turborepo.md) | Monorepo with pnpm workspaces and Turborepo |
| [0002](adr/0002-shared-schema-multitenancy.md) | Shared database with tenant_id, composite FKs and RLS |
| [0003](adr/0003-tenant-context-and-dal.md) | Server-derived tenant context and a server-only DAL |
| [0004](adr/0004-prisma7-setup.md) | Prisma 7 configuration, driver adapter, multi-file schema |
| [0005](adr/0005-auth-betterauth-argon2.md) | BetterAuth for identity, Argon2id, own RBAC |
| [0006](adr/0006-region-and-portability.md) | Single region, standard-Postgres portability |
| [0007](adr/0007-jobs-pgboss-outbox.md) | pg-boss and the transactional outbox |
| [0008](adr/0008-realtime-socketio.md) | Socket.IO as a non-critical delivery channel |
| [0009](adr/0009-caching-policy.md) | Cache Components policy for tenant data |
| [0010](adr/0010-money-and-effective-dating.md) | Decimal money, effective dating, append-only ledgers |
| [0011](adr/0011-file-storage.md) | Private object storage with signed URLs |
| [0012](adr/0012-pdf-generation.md) | PDF generation with headless Chromium |
