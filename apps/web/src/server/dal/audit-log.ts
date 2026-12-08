import "server-only";
import type { DbClient } from "@dmhr/database";
import { PAGE_SIZE } from "@dmhr/validation";
import { audit } from "../audit";
import { type TenantContext, inTenant, requirePermission } from "../context";

export type AuditEntryView = {
  id: string;
  occurredAt: Date;
  actorType: string;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  changes: unknown;
  ip: string | null;
};

/**
 * The audit log (MODULES D, PERMISSIONS §3: `audit.view` is a sensitive group because entries
 * hold before and after values). Every read of it is itself audited.
 */
export async function listAuditLog(
  db: DbClient,
  ctx: TenantContext,
  filter: { page: number; entityType?: string },
): Promise<{ items: AuditEntryView[]; hasMore: boolean }> {
  requirePermission(ctx, "audit.view");
  return inTenant(db, ctx, async (tx) => {
    const rows = await tx.auditLog.findMany({
      where: { tenantId: ctx.tenantId, ...(filter.entityType ? { entityType: filter.entityType } : {}) },
      orderBy: { occurredAt: "desc" },
      skip: (filter.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
    });
    const userIds = [...new Set(rows.map((r) => r.actorUserId).filter((id): id is string => id !== null))];
    const users = userIds.length
      ? await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(users.map((u) => [u.id, u.name]));
    await audit(tx, ctx, {
      action: "audit_log.view",
      entityType: "audit_log",
      changes: { page: filter.page, entityType: filter.entityType ?? null },
    });
    return {
      items: rows.slice(0, PAGE_SIZE).map((r) => ({
        id: r.id,
        occurredAt: r.occurredAt,
        actorType: r.actorType,
        actorName: r.actorUserId ? (names.get(r.actorUserId) ?? null) : null,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        changes: r.changes,
        ip: r.ip,
      })),
      hasMore: rows.length > PAGE_SIZE,
    };
  });
}

export type AccessEventView = {
  id: string;
  at: Date;
  name: string;
  email: string;
  ip: string | null;
  userAgent: string | null;
};

/** Tenant-visible access history: the first access of each session (MODULES D, `audit.login.view`). */
export async function listAccessEvents(
  db: DbClient,
  ctx: TenantContext,
  filter: { page: number },
): Promise<{ items: AccessEventView[]; hasMore: boolean }> {
  requirePermission(ctx, "audit.login.view");
  const rows = await inTenant(db, ctx, (tx) =>
    tx.tenantAccessEvent.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { at: "desc" },
      skip: (filter.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
      select: {
        id: true,
        at: true,
        ip: true,
        userAgent: true,
        membership: { select: { user: { select: { name: true, email: true } } } },
      },
    }),
  );
  return {
    items: rows.slice(0, PAGE_SIZE).map((r) => ({
      id: r.id,
      at: r.at,
      name: r.membership.user.name,
      email: r.membership.user.email,
      ip: r.ip,
      userAgent: r.userAgent,
    })),
    hasMore: rows.length > PAGE_SIZE,
  };
}
