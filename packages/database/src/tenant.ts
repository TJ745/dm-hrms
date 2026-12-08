import type { DbClient } from "./client";

export type TenantScope = {
  tenantId: string;
  userId: string | null;
};

/** The transaction client handed to callbacks of `$transaction`. */
export type Tx = Parameters<Parameters<DbClient["$transaction"]>[0]>[0];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// maxWait: how long to queue for a pooled connection before failing. Prisma's default of 2 s is
// too short at Neon's round-trip times under load (Phase 4 spike 1).
// timeout: the longest a transaction may stay open.
const TX_OPTIONS = { isolationLevel: "ReadCommitted", maxWait: 5_000, timeout: 15_000 } as const;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/**
 * Runs `fn` in a transaction where Postgres row-level security sees this tenant (ARCHITECTURE §6.2).
 *
 * `set_config(..., true)` is local to the transaction, so it is safe behind Neon's
 * transaction-mode pooler: the setting can't leak to the next user of the connection.
 * With no tenant set, the policies compare against NULL and return nothing (fail closed).
 */
export async function withTenant<T>(db: DbClient, scope: TenantScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!UUID.test(scope.tenantId)) throw new Error("withTenant: tenantId must be a UUID");
  if (scope.userId !== null && !UUID.test(scope.userId)) throw new Error("withTenant: userId must be a UUID or null");

  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${scope.tenantId}, true), set_config('app.user_id', ${scope.userId ?? ""}, true)`;
    return fn(tx);
  }, TX_OPTIONS);
}

/**
 * Inside `withUser`, switches row-level security to a tenant once it is known, so resolving a
 * tenant from its slug and loading the member's access take one transaction. The caller must
 * have just checked the user's membership in that tenant.
 */
export async function setTenant(tx: Tx, tenantId: string): Promise<void> {
  if (!UUID.test(tenantId)) throw new Error("setTenant: tenantId must be a UUID");
  await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
}

/**
 * Runs `fn` with only the user set (no tenant). Row-level security then shows the user's own
 * memberships, the tenants they belong to (class TM) and their own login history (class U),
 * and nothing from any tenant table. Used to resolve a tenant from its slug before the tenant
 * is known, and by account pages that list the user's workspaces.
 */
export async function withUser<T>(db: DbClient, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!UUID.test(userId)) throw new Error("withUser: userId must be a UUID");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  }, TX_OPTIONS);
}
