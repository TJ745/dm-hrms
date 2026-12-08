import { isBuildPhase, serverEnv } from "./env";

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
