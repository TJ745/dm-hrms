# ADR-0003: Server-derived tenant context and a server-only DAL

**Status:** Accepted, 2026-12-08 · **Date:** 2026-12-08

## Context
Next.js 16 treats every Server Action as a public POST endpoint, and recommends a server-only data access layer (DAL) that returns DTOs. Browser-supplied tenant IDs must never be trusted.

## Decision
- `getTenantContext()` (memoized with React `cache()`) resolves session → user → membership by URL slug → roles, scopes and plan features.
- Every read and mutation goes through a `server-only` DAL that:
  - checks permission, scope and feature;
  - validates input with Zod;
  - runs inside `withTenant`;
  - writes audit and outbox rows in the same transaction;
  - returns DTOs that drop sensitive fields.
- Raw Prisma can be imported only inside DAL folders (lint rule).
- An explicit `withTenant(ctx, fn)` helper is used instead of a Prisma client extension, because of community reports that `$transaction` misbehaves on extended clients.

## Consequences
- One place to review security. Actions and route handlers stay thin.
- Every DAL operation is registered so the cross-tenant test suite covers it automatically.
