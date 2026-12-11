import "server-only";
import type { DbClient, Prisma, Tx } from "@dmhr/database";
import { type TenantContext, inTenant } from "../context";
import { enqueue } from "../outbox";
import { DomainError } from "../result";

/**
 * In-app notifications (MODULES P; D15). Created in the same transaction as the event they
 * report, then announced to the recipient's open tabs through the outbox and realtime.
 * Stored as a message key plus parameters and rendered in the reader's language.
 * Email and push channels, and per-category preferences, arrive in Phase 14.
 */
export type NotificationInput = {
  recipientMembershipId: string;
  category: "approvals" | "requests" | "account" | "documents" | "employees" | "attendance" | "payroll";
  /** Key under notifications.events in packages/i18n. */
  eventCode: string;
  /** Message parameters: IDs, names and counts, never salaries or other sensitive values. */
  params?: Record<string, string | number>;
  entityType?: string;
  entityId?: string;
  /** Path inside the tenant, without the slug. */
  linkPath?: string;
};

export async function notify(tx: Tx, tenantId: string, input: NotificationInput): Promise<void> {
  const recipient = await tx.tenantMembership.findFirst({
    where: { tenantId, id: input.recipientMembershipId, status: "active" },
    select: { userId: true },
  });
  if (!recipient) return; // deactivated members get nothing new
  const n = await tx.notification.create({
    data: {
      tenantId,
      recipientMembershipId: input.recipientMembershipId,
      category: input.category,
      eventCode: input.eventCode,
      params: (input.params ?? {}) as Prisma.InputJsonObject,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      linkPath: input.linkPath ?? null,
    },
    select: { id: true },
  });
  await enqueue(tx, tenantId, {
    type: "notification.created",
    payload: { notificationId: n.id, userId: recipient.userId, membershipId: input.recipientMembershipId },
  });
}

export type NotificationItem = {
  id: string;
  category: string;
  eventCode: string;
  params: Record<string, string | number>;
  linkPath: string | null;
  readAt: Date | null;
  createdAt: Date;
};

export const NOTIFICATIONS_PAGE = 30;

/** The member's own notifications only, newest first. */
export async function listNotifications(
  db: DbClient,
  ctx: TenantContext,
  opts: { page: number; unreadOnly?: boolean },
): Promise<{ items: NotificationItem[]; hasMore: boolean }> {
  const rows = await inTenant(db, ctx, (tx) =>
    tx.notification.findMany({
      where: {
        tenantId: ctx.tenantId,
        recipientMembershipId: ctx.membershipId,
        ...(opts.unreadOnly ? { readAt: null } : {}),
      },
      orderBy: { createdAt: "desc" },
      skip: (opts.page - 1) * NOTIFICATIONS_PAGE,
      take: NOTIFICATIONS_PAGE + 1,
      select: {
        id: true,
        category: true,
        eventCode: true,
        params: true,
        linkPath: true,
        readAt: true,
        createdAt: true,
      },
    }),
  );
  return {
    items: rows
      .slice(0, NOTIFICATIONS_PAGE)
      .map((r) => ({ ...r, params: r.params as Record<string, string | number> })),
    hasMore: rows.length > NOTIFICATIONS_PAGE,
  };
}

export async function unreadCount(db: DbClient, ctx: TenantContext): Promise<number> {
  return inTenant(db, ctx, (tx) =>
    tx.notification.count({ where: { tenantId: ctx.tenantId, recipientMembershipId: ctx.membershipId, readAt: null } }),
  );
}

export async function markNotificationsRead(
  db: DbClient,
  ctx: TenantContext,
  input: { all: true } | { ids: string[] },
): Promise<{ updated: number }> {
  const result = await inTenant(db, ctx, (tx) =>
    tx.notification.updateMany({
      where: {
        tenantId: ctx.tenantId,
        recipientMembershipId: ctx.membershipId,
        readAt: null,
        ...("ids" in input ? { id: { in: input.ids } } : {}),
      },
      data: { readAt: ctx.now() },
    }),
  );
  if ("ids" in input && input.ids.length === 1 && result.count === 0) {
    // Already read, or not the member's own: either way nothing to report.
    return { updated: 0 };
  }
  return { updated: result.count };
}

/** The notification's link, after checking it belongs to the member. */
export async function openNotification(db: DbClient, ctx: TenantContext, id: string): Promise<string | null> {
  return inTenant(db, ctx, async (tx) => {
    const n = await tx.notification.findFirst({
      where: { tenantId: ctx.tenantId, id, recipientMembershipId: ctx.membershipId },
      select: { id: true, linkPath: true, readAt: true },
    });
    if (!n) throw new DomainError("NOT_FOUND");
    if (!n.readAt) await tx.notification.update({ where: { id: n.id }, data: { readAt: ctx.now() } });
    return n.linkPath;
  });
}
