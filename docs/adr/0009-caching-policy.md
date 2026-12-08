# ADR-0009: Cache Components policy for tenant data

**Status:** Accepted, 2026-12-08 · **Date:** 2026-12-08

## Context
The scaffold enables `cacheComponents` and `partialPrefetching`. Next.js 16 stores cache keys and tags in plain text, and a shared server cache keyed wrongly can leak data across tenants or across permission scopes.

## Decision
- Data that varies by permission scope (employees, payroll, attendance, leave, documents) is **never** cached on the server.
- `use cache: private` is allowed for per-user UI data.
- Tenant-wide reference data may use plain `use cache`, only in unexported functions keyed by `tenantId`, with tag `t:{tenantId}:{area}`, invalidated with `updateTag` in the mutation.
- No personal data in cache keys or tags.
- `'use cache'` is allowed only in `server/cache/**` (lint rule).

## Consequences
- Fewer cache hits, by design. Performance comes from indexed queries and streaming rather than from caching sensitive data.
