# ADR-0005: BetterAuth for identity, Argon2id, own RBAC

**Status:** Accepted, 2026-12-08 (D6) · **Date:** 2026-12-08

## Context
The stack mandates BetterAuth and Argon2. Tenancy and RBAC with branch and department scopes go beyond BetterAuth's organization plugin. BetterAuth hashes with scrypt by default, but supports custom `hash`/`verify` functions.

## Decision
- BetterAuth handles identity only: email and password, email verification, password reset, sessions, two-factor (TOTP), the Expo plugin, and database-backed rate limiting.
- Passwords use Argon2id through `@node-rs/argon2`. Phase 5 tuned the parameters to m = 64 MiB, t = 3, p = 1 (about 111 ms per hash on the development machine; re-measured on the production hosts in Phase 18).
- Tenancy, memberships, roles and scopes live in Dm HR's own tables (PERMISSIONS.md).
- Platform staff are marked in `platform_admin`, and 2FA is required for them.
- Session cookie cache is off.

## Consequences
- Phone verification and reset need an SMS provider (D20). Phone login is postponed (D31), and one-time codes go by email (D32).
- Plugin compatibility with Prisma 7 is checked in Phase 4 spike 4.
- Phase 5: the web UI signs in through Server Actions that call `auth.api`. BetterAuth's limiter only covers its HTTP endpoints, so the app limits those actions itself. Unused endpoints (passwordless sign-in, link-based reset and verification, account deletion) are disabled.
- Phase 5: BetterAuth reads the client address from one header the app sets after resolving X-Forwarded-For against `TRUSTED_PROXY_HOPS`. It never trusts the raw header.
