import "server-only";
import type { Prisma, Tx } from "@dmhr/database";

/** Who acted. A TenantContext satisfies it; signup and invitation acceptance build one by hand. */
export type AuditActor = {
  tenantId: string;
  userId: string | null;
  membershipId: string | null;
  isSupportGrant?: boolean;
  /** Platform staff acting on a tenant (a super admin creating it, MODULES A). */
  isPlatform?: boolean;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
};

export type AuditEntry = {
  /** entity.verb, e.g. membership.deactivate */
  action: string;
  entityType: string;
  entityId?: string | null;
  /** Changed fields only: { field: [before, after] }. Never secrets or tokens. */
  changes?: Record<string, [unknown, unknown]> | Record<string, unknown> | null;
};

/**
 * Writes an audit entry in the caller's transaction (ARCHITECTURE §8.1 step 6), so the entry
 * exists if and only if the change committed. audit_log is append-only by grant.
 */
export async function audit(tx: Tx, ctx: AuditActor, entry: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      tenantId: ctx.tenantId,
      actorType: ctx.isPlatform ? "platform" : ctx.isSupportGrant ? "support" : "user",
      actorUserId: ctx.userId,
      actorMembershipId: ctx.membershipId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      changes: (entry.changes ?? undefined) as Prisma.InputJsonValue | undefined,
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
    },
  });
}

/** Builds { field: [before, after] } for the fields that changed. */
export function diff<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
): Record<string, [unknown, unknown]> {
  const changes: Record<string, [unknown, unknown]> = {};
  for (const key of Object.keys(after)) {
    const a = before[key];
    const b = after[key];
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[key] = [a, b];
  }
  return changes;
}
