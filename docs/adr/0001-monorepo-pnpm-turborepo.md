# ADR-0001: Monorepo with pnpm workspaces and Turborepo

**Status:** Accepted, 2026-12-08 (D2) · **Date:** 2026-12-08

## Context
Web, mobile, realtime and worker apps share validation schemas, business rules, permissions and i18n. The repository currently holds a single Next.js scaffold at the root.

## Decision
- Use pnpm workspaces with Turborepo for task orchestration and caching.
- Move the existing scaffold to `apps/web` in Phase 4.
- Shared code lives in `packages/*`, with import rules enforced by lint (ARCHITECTURE §4.1).

## Consequences
- One version of each shared dependency, and atomic changes across apps.
- Expo needs monorepo-aware Metro and pnpm settings, verified in a Phase 4 spike.
- CI gets cached builds and tests per package.
