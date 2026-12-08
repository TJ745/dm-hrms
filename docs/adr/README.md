# Architecture Decision Records

Each record has a status, context, decision and consequences. A record never changes once it is accepted. A new ADR supersedes it instead.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-monorepo-pnpm-turborepo.md) | Monorepo with pnpm workspaces and Turborepo | Accepted (D2) |
| [0002](0002-shared-schema-multitenancy.md) | Shared database with tenant_id, composite FKs and RLS | Accepted (D5) |
| [0003](0003-tenant-context-and-dal.md) | Server-derived tenant context and a server-only DAL | Accepted |
| [0004](0004-prisma7-setup.md) | Prisma 7 configuration, driver adapter, multi-file schema | Accepted |
| [0005](0005-auth-betterauth-argon2.md) | BetterAuth for identity, Argon2id, own RBAC | Accepted (D6) |
| [0006](0006-region-and-portability.md) | Single region and standard-Postgres portability | Accepted (D19) |
| [0007](0007-jobs-pgboss-outbox.md) | pg-boss and the transactional outbox | Accepted |
| [0008](0008-realtime-socketio.md) | Socket.IO as a non-critical delivery channel | Accepted |
| [0009](0009-caching-policy.md) | Cache Components policy for tenant data | Accepted |
| [0010](0010-money-and-effective-dating.md) | Decimal money, effective dating, append-only ledgers | Accepted |
| [0011](0011-file-storage.md) | Private object storage with signed URLs | Accepted |
| [0012](0012-pdf-generation.md) | PDF generation with headless Chromium | Accepted (D16) |
