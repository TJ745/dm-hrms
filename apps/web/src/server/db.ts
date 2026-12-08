import "server-only";
import { createClient, type DbClient } from "@dmhr/database";
import { serverEnv } from "@/env";

// One pool per server process and role (ARCHITECTURE §10.2). Kept on globalThis so
// hot reload in development doesn't open a new pool on every edit.
const globalForDb = globalThis as unknown as { dmhrAppDb?: DbClient };

/** dmhr_app: row-level security applies. Every tenant read and write goes through withTenant. */
export function appDb(): DbClient {
  globalForDb.dmhrAppDb ??= createClient({
    connectionString: serverEnv().DATABASE_URL_APP,
    applicationName: "dmhr-web",
  });
  return globalForDb.dmhrAppDb;
}
