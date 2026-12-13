import * as Sentry from "@sentry/nextjs";
import { isBuildPhase, serverEnv } from "./env";
import { sentryPrivacy } from "./sentry-options";

/**
 * Fail fast on a broken environment. Next.js only logs an instrumentation error and
 * keeps listening, so exit explicitly: a misconfigured container must stop and be
 * reported, not serve 500s.
 */
export function assertServerEnvironment(): void {
  if (isBuildPhase()) return;
  try {
    serverEnv();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

/** Sentry on the server (D89): on only when SENTRY_DSN is set. */
export function startErrorTracking(): void {
  if (isBuildPhase()) return;
  const env = serverEnv();
  if (!env.SENTRY_DSN) return;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT,
    ...sentryPrivacy,
    // The browser posts through /api/monitoring (same origin, so no CSP change); only this
    // DSN is forwarded.
    integrations: [Sentry.serveTunnelIntegration()],
  });
}
