import type { DbClient } from "./client";

export type TenantScope = {
  tenantId: string;
  userId: string | null;
};

/** The transaction client handed to callbacks of `$transaction`. */
export type Tx = Parameters<Parameters<DbClient["$transaction"]>[0]>[0];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${scope.tenantId}, true), set_config('app.user_id', ${scope.userId ?? ""}, true)`;
      return fn(tx);
    },
    // maxWait: how long to queue for a pooled connection before failing (Prisma's default is 2 s).
    // timeout: the longest a tenant transaction may stay open.
    { isolationLevel: "ReadCommitted", maxWait: 5_000, timeout: 15_000 },
  );
}
