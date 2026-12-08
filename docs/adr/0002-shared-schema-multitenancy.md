# ADR-0002: Shared database with tenant_id, composite FKs and RLS

**Status:** Accepted, 2026-12-08 (D5) · **Date:** 2026-12-08

## Context
Many tenants, from 5 to 10,000 employees each. The isolation requirements are strict (master prompt §5). The options were a database per tenant, a schema per tenant, or a shared schema.

## Decision
- Shared schema, with `tenant_id` on every tenant table.
- `UNIQUE (tenant_id, id)` on every tenant table, and **composite** foreign keys between tenant tables.
- PostgreSQL RLS, `ENABLE` + `FORCE`, with the policy `tenant_id = app_tenant()`, set per transaction with `set_config(..., true)`.
- The application role has no `BYPASSRLS`.

## Consequences
- One set of migrations and simple operations. Scales to many tenants.
- Isolation relies on four layers, not on code discipline alone (ARCHITECTURE §6).
- Every query runs in a transaction that sets the tenant: one extra statement per transaction, which is acceptable.
- Never use `SET NULL` on composite foreign keys (it would null `tenant_id`). Use `RESTRICT`.
- Neither per-tenant restore nor per-tenant regions is possible. Export and import tooling covers those needs (ADR-0006).
