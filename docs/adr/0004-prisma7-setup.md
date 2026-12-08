# ADR-0004: Prisma 7 configuration, driver adapter, multi-file schema

**Status:** Accepted, 2026-12-08 · **Date:** 2026-12-08

## Context
Prisma 7 changed the setup:
- The datasource URL moves to `prisma.config.ts`.
- A driver adapter is required.
- The `prisma-client` generator needs an explicit output path.
- The client is published as ESM.
- `.env` files aren't loaded automatically.
- A multi-file schema is configured by pointing `schema` at a folder (generally available since 6.7).

## Decision
- `packages/database/prisma.config.ts` points to the `prisma/` folder (`schema.prisma` plus `models/*.prisma`) and `prisma/migrations`, with the **direct** connection URL for the CLI. Environment variables are loaded explicitly.
- Runtime uses `@prisma/adapter-pg` (a TCP pool) against Neon's **pooled** endpoint. The servers are long-running containers, not serverless functions.
- RLS policies, triggers, exclusion constraints, partial indexes and grants live as hand-edited SQL in migrations created with `--create-only`.

## Consequences
- These points must be verified in Phase 4 spikes 1–3 (ARCHITECTURE §18): transactions and `set_config` through the pooler, no migration drift from custom SQL, composite foreign keys sharing `tenant_id`.
- If a spike fails, the alternative goes back to the owner for approval.
