import { type SubscriptionEvent, type SubscriptionState, transition } from "@dmhr/business-logic";
import type { Tx } from "@dmhr/database";

/** Cancelled tenants keep a read-only export for 90 days, then are purged (Q12). */
export const RETENTION_DAYS = 90;
const DAY = 86_400_000;

export type LifecycleOptions = {
  now: Date;
  /** null for the system (jobs, webhooks). */
  actorUserId: string | null;
  reason?: string;
  ip?: string | null;
  requestId?: string | null;
};

/**
 * Applies a subscription event (state machine in @dmhr/business-logic) and mirrors the
 * result on the tenant (PRD §3.3), with a platform audit entry. Call with the subscription
 * row locked.
 */
export async function applyEvent(
  tx: Tx,
  tenantId: string,
  event: SubscriptionEvent,
  options: LifecycleOptions,
): Promise<{ from: SubscriptionState; to: SubscriptionState }> {
  const sub = await tx.subscription.findUniqueOrThrow({
    where: { tenantId },
    select: { status: true, suspensionCause: true },
  });
  const from: SubscriptionState = { status: sub.status, suspension: sub.suspensionCause };
  const to = transition(from, event);
  const cancelled = to.status === "cancelled" && from.status !== "cancelled";

  await tx.subscription.update({
    where: { tenantId },
    data: {
      status: to.status,
      suspensionCause: to.suspension,
      version: { increment: 1 },
      ...(to.status === "active" || to.status === "trialing" ? { pastDueSince: null, dunningRetries: 0 } : {}),
      ...(event.type === "payment_failed" && from.status === "active"
        ? { pastDueSince: options.now, dunningRetries: 0 }
        : {}),
      ...(cancelled ? { cancelledAt: options.now, cancelAtPeriodEnd: false } : {}),
    },
  });
  await tx.tenant.update({
    where: { id: tenantId },
    data: {
      status: to.status,
      suspendedReason: to.status === "suspended" ? (options.reason ?? to.suspension) : null,
      ...(cancelled
        ? { cancelledAt: options.now, purgeAfter: new Date(options.now.getTime() + RETENTION_DAYS * DAY) }
        : {}),
    },
  });
  await tx.platformAuditLog.createMany({
    data: [
      {
        actorUserId: options.actorUserId,
        action: `subscription.${event.type}`,
        targetTenantId: tenantId,
        details: { from: from.status, to: to.status, ...(options.reason ? { reason: options.reason } : {}) },
        ip: options.ip ?? null,
        requestId: options.requestId ?? null,
      },
    ],
  });
  return { from, to };
}

/** Locks the tenant's subscription row for the rest of the transaction. */
export async function lockSubscription(tx: Tx, tenantId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM subscription WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
}
