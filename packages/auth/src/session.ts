/**
 * Session policy (ARCHITECTURE §7.2): 12 hours idle, 30 days absolute, for tenant users.
 * Platform admins (8 hours absolute) arrive with the platform console in Phase 6.
 *
 * BetterAuth handles the idle limit: a session expires `idleSeconds` after its last refresh,
 * and any request more than `refreshAfterSeconds` after the last refresh extends it. The
 * absolute limit is checked by the app on every request with `pastAbsoluteLimit`.
 */
export const SESSION_POLICY = {
  idleSeconds: 12 * 60 * 60,
  refreshAfterSeconds: 15 * 60,
  absoluteSeconds: 30 * 24 * 60 * 60,
} as const;

export function pastAbsoluteLimit(createdAt: Date, now: Date = new Date()): boolean {
  return now.getTime() - createdAt.getTime() > SESSION_POLICY.absoluteSeconds * 1000;
}

/**
 * Per-tenant revocation (DATABASE.md §3.3): a membership's `sessions_revoked_at` closes the
 * tenant to sessions created before it, without logging the user out of other tenants.
 */
export function revokedForTenant(sessionCreatedAt: Date, sessionsRevokedAt: Date | null): boolean {
  return sessionsRevokedAt !== null && sessionCreatedAt.getTime() <= sessionsRevokedAt.getTime();
}
