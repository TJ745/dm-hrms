import "server-only";
import { createClient, type DbClient } from "@dmhr/database";
import { serverEnv } from "@/env";

const globalForDb = globalThis as unknown as { dmhrPlatformDb?: DbClient };

/**
 * dmhr_platform: BYPASSRLS, with grants limited to what platform code needs (ARCHITECTURE §6.2,
 * §10.2). Only modules in src/server/platform may import this file (ESLint boundary rule):
 * they answer narrow questions that can't wait for a tenant context, such as "which tenant
 * does this invitation token belong to?".
 */
export function platformDb(): DbClient {
  globalForDb.dmhrPlatformDb ??= createClient({
    connectionString: serverEnv().DATABASE_URL_PLATFORM,
    applicationName: "dmhr-web-platform",
    max: 3,
  });
  return globalForDb.dmhrPlatformDb;
}
