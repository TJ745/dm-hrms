# Dm HR — Developer Setup

| | |
|---|---|
| Version | 0.1 (Phase 4) |
| Date | 2026-12-08 |
| Audience | Developers working on this repository |

## 1. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | 24 (see `.nvmrc`) | `engines` requires ≥ 24 |
| pnpm | 12.8.1 (`packageManager` in `package.json`) | `npm install --global pnpm@12.8.1` or Corepack |
| Docker Desktop | current | Local object storage and mail only (D28) |
| Neon account | — | A project in **AWS Frankfurt (aws-eu-central-1)** (D19) |

## 2. First-time setup

1. **Install dependencies.** `pnpm install`. This also generates the Prisma clients. pnpm only runs the dependency build scripts approved in `pnpm-workspace.yaml` (`allowBuilds`).
2. **Create `.env`.** Copy `.env.example` to `.env` at the repo root. One file serves every app. Set `BETTER_AUTH_SECRET`, for example with `openssl rand -base64 32`. `.env` is git-ignored and never enters a Docker image.
3. **Start the local services.** Run `docker compose up -d`. This starts:
   - **RustFS** (S3-compatible storage): API at http://localhost:9000, console at http://localhost:9001 (`dmhr-dev` / `dmhr-dev-secret`). The storage integration test creates the `dmhr-dev` bucket on its first run.
   - **Mailpit**: SMTP on port 1025, inbox at http://localhost:8025.
4. **Set up the database** (D27). In Neon, create a `dev` branch. Copy its connection string for the default owner role (pooled or direct; bootstrap connects directly) into `NEON_BOOTSTRAP_URL` in `.env`. Paste it only into `.env`, never into chat or a ticket. Then run:
   ```bash
   pnpm db:bootstrap   # creates dmhr_owner, dmhr_app, dmhr_platform, dmhr_jobs and the dmhr database; writes their URLs into .env
   pnpm db:migrate     # applies migrations as dmhr_owner
   ```
   Bootstrap is safe to re-run. It rotates the four role passwords and rewrites only the four `DATABASE_URL_*` lines.
5. **Run the apps.** `pnpm dev` starts:
   - web: http://localhost:3000
   - the worker
   - realtime: http://localhost:4001

   The web app opens in Arabic (RTL) by default. `/api/health` reports database reachability.

The web server and the worker stop at startup with a readable list if a required variable is missing.

## 3. Everyday commands

| Command | What it does |
|---|---|
| `pnpm dev` | All apps in watch mode |
| `pnpm build` | Builds web, worker and realtime |
| `pnpm lint` | ESLint, including the architecture rules (below) |
| `pnpm typecheck` | Strict TypeScript across the workspace |
| `pnpm test` | Unit tests and the i18n key-parity check; no services needed |
| `pnpm format` / `pnpm format:check` | Prettier (approved docs and SQL migrations are excluded) |
| `pnpm db:migrate` | Apply migrations (owner role) |
| `pnpm db:generate` | Regenerate the Prisma clients |

Tests that need services:

| Command | Needs | Covers |
|---|---|---|
| `pnpm --filter @dmhr/storage test:integration` | Docker | Signed uploads (type and length enforced, expiry), downloads, magic bytes |
| `pnpm --filter @dmhr/notifications test:integration` | Docker | SMTP delivery to Mailpit |
| `pnpm --filter @dmhr/worker test:integration` | Neon | pg-boss queues and schedules |
| `pnpm --filter @dmhr/database spike` | Neon | Tenant isolation (RLS through the pooler), migration drift, composite FKs, constraints, BetterAuth. Uses a temporary `dmhr_spike` database. |
| `pnpm --filter @dmhr/web test:e2e` | Neon and a web build | Smoke suite in Arabic RTL and English LTR, desktop and mobile widths, with axe checks |
| `pnpm --filter @dmhr/worker spike:pdf` | — | Renders a sample payslip in Arabic and English |

Browsers for Playwright: `pnpm --filter @dmhr/web exec playwright install --only-shell chromium`.

## 4. Repository layout

| Path | Contents |
|---|---|
| `apps/web` | Next.js 16 app (App Router, Server Components and Actions) |
| `apps/worker` | Background jobs (pg-boss) and PDF rendering (headless Chromium) |
| `apps/realtime` | Socket.IO gateway. Refuses every connection until Phase 5 adds authentication. |
| `apps/mobile` | Expo app skeleton (built out in Phase 15) |
| `packages/config` | Shared TypeScript and ESLint configuration |
| `packages/database` | Prisma schema, migrations, client, `withTenant`, role bootstrap |
| `packages/auth` | Password hashing (Argon2id); BetterAuth setup arrives in Phase 5 |
| `packages/ui` | Design tokens and shadcn/ui components (DESIGN_SYSTEM.md) |
| `packages/i18n` | Locales and the Arabic and English messages |
| `packages/storage` | Object storage adapter: tenant-scoped keys, signed URLs, magic bytes |
| `packages/notifications` | Email (SMTP) |

## 5. Rules the tooling enforces

- **Environment.** Only each app's `env.ts`, plus config files, scripts and tests, may read `process.env`.
- **Database access.** In the web app, only `src/server/**` may import `@dmhr/database`.
- **Direction.** Physical Tailwind classes (`ml-*`, `pr-*`, `left-*`, `text-left`, `rounded-l-*`, …) are lint errors. Use the logical ones (`ms-*`, `pe-*`, `start-*`, `text-start`, …).
- **Translations.** Every message key must exist in both `ar.json` and `en.json` (`pnpm test` fails otherwise).

## 6. Docker images

Build from the repo root:

```bash
docker build -f apps/web/Dockerfile -t dmhr-web .
docker build -f apps/worker/Dockerfile -t dmhr-worker .
docker build -f apps/realtime/Dockerfile -t dmhr-realtime .
```

How the images are built:
- Each image builds from a `turbo prune` of the workspace and runs as the unprivileged `node` user.
- Configuration comes only from the environment.
- The worker image contains Chromium's headless shell. Its `PLAYWRIGHT_VERSION` build argument must match `playwright-core` in `apps/worker/package.json`; the build fails if they differ.

## 7. Continuous integration

`.github/workflows/ci.yml` implements TESTING §9. When the GitHub repository is created (D29), configure:

| Kind | Name | Value |
|---|---|---|
| Secret | `NEON_API_KEY` | A Neon API key that can create and delete branches |
| Variable | `NEON_PROJECT_ID` | The Dm HR Neon project |
| Variable | `NEON_OWNER_ROLE` | Optional. The project's owner role (default `neondb_owner`). |

Each run creates a temporary branch from the project's default branch and deletes it at the end, even when the run fails.
