# ADR-0005: BetterAuth for identity, Argon2id, own RBAC

**Status:** Accepted, 2026-12-08 (D6) · **Date:** 2026-12-08

## Context
The stack mandates BetterAuth and Argon2. Tenancy and RBAC with branch and department scopes go beyond BetterAuth's organization plugin. BetterAuth hashes with scrypt by default, but supports custom `hash`/`verify` functions.

## Decision
- BetterAuth handles identity only: email and password, phone number, email and phone verification, password reset, sessions, two-factor (TOTP), the Expo plugin, and database-backed rate limiting.
- Passwords use Argon2id through `@node-rs/argon2`, with the OWASP baseline (m = 19 MiB, t = 2, p = 1) tuned in Phase 5.
- Tenancy, memberships, roles and scopes live in Dm HR's own tables (PERMISSIONS.md).
- Platform staff are marked in `platform_admin`, and 2FA is required for them.
- Session cookie cache is off or ≤ 60 s.

## Consequences
- Phone verification and reset need an SMS provider (D20).
- Plugin compatibility with Prisma 7 is checked in Phase 4 spike 4.
