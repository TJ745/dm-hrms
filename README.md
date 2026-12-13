# Dm HR

Multi-tenant HR, attendance and payroll SaaS for companies in Saudi Arabia. Arabic-first (RTL) with full English support.

## Quick start

Requires Node 24, pnpm 12.8.1 and Docker Desktop. Full instructions are in [docs/SETUP.md](docs/SETUP.md).

```bash
pnpm install
cp .env.example .env        # then set BETTER_AUTH_SECRET and NEON_BOOTSTRAP_URL
docker compose up -d        # local storage (RustFS) and mail (Mailpit)
pnpm db:bootstrap           # database roles and connection strings
pnpm db:migrate
pnpm dev                    # web on http://localhost:3000
```

## Repository

A pnpm and Turborepo monorepo:

- `apps/`: web (Next.js), worker, realtime and mobile (Expo)
- `packages/`: database, auth, ui, i18n, storage, notifications and shared config

## Documentation

| Document | Contents |
|---|---|
| [PRD](docs/PRD.md) | Product requirements and the decision log |
| [Development roadmap](docs/DEVELOPMENT_ROADMAP.md) | Phases and their status |
| [Architecture](docs/ARCHITECTURE.md) | System design, plus ADRs in [docs/adr](docs/adr) |
| [Database](docs/DATABASE.md) | Schema, tenancy and row-level security |
| [Permissions](docs/PERMISSIONS.md) | Roles and access scopes |
| [API and server actions](docs/API_AND_SERVER_ACTIONS.md) | Server interface conventions |
| [Modules](docs/MODULES.md) and [Calculations](docs/CALCULATIONS.md) | Functional scope and payroll rules |
| [Design system](docs/DESIGN_SYSTEM.md) | Tokens, components and RTL rules |
| [Testing](docs/TESTING.md) | Test strategy and the CI gates |
| [Setup](docs/SETUP.md) | Developer setup and commands |
| [Changelog](docs/CHANGELOG.md) | Notable changes |
# dm-hrms
