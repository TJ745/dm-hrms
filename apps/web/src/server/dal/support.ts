import "server-only";
import type { DbClient } from "@dmhr/database";
import type { supportDecisionInput } from "@dmhr/validation";
import type { z } from "zod";
import { audit } from "../audit";
import { type TenantContext, inTenant } from "../context";
import { enqueue } from "../outbox";
import { DomainError } from "../result";

export type SupportGrantView = {
  id: string;
  requesterName: string;
  requesterEmail: string;
  reason: string;
  hours: number;
  status: "requested" | "approved" | "rejected" | "revoked" | "expired";
  requestedAt: Date;
  endsAt: Date | null;
  includeSensitive: boolean;
};

/** Support access is the account owner's decision (MODULES A, D8). */
function requireOwner(ctx: TenantContext): void {
  if (ctx.restricted) throw new DomainError("TENANT_SUSPENDED");
  if (!ctx.isOwner) throw new DomainError("FORBIDDEN", "errors.support.ownerOnly");
}

export async function listSupportGrants(db: DbClient, ctx: TenantContext): Promise<SupportGrantView[]> {
  requireOwner(ctx);
  const now = ctx.now();
  const rows = await inTenant(db, ctx, (tx) =>
    tx.supportAccessGrant.findMany({
      where: { tenantId: ctx.tenantId },
      include: { platformUser: { select: { name: true, email: true } } },
      orderBy: { requestedAt: "desc" },
      take: 50,
    }),
  );
  return rows.map((g) => ({
    id: g.id,
    requesterName: g.platformUser.name,
    requesterEmail: g.platformUser.email,
    reason: g.reason,
    hours: Math.round(g.durationMinutes / 60),
    status: g.status === "approved" && g.endsAt && g.endsAt <= now ? "expired" : g.status,
    requestedAt: g.requestedAt,
    endsAt: g.endsAt,
    includeSensitive: g.includeSensitive,
  }));
}

export async function countPendingSupportRequests(db: DbClient, ctx: TenantContext): Promise<number> {
  if (!ctx.isOwner || ctx.restricted) return 0;
  return inTenant(db, ctx, (tx) =>
    tx.supportAccessGrant.count({ where: { tenantId: ctx.tenantId, status: "requested" } }),
  );
}

/**
 * Approves or rejects a support request. Approval gives the requester a temporary support
 * membership: read-only, ending when the grant ends, with sensitive data only when the owner
 * ticked "include sensitive data" (PERMISSIONS §6).
 */
export async function decideSupportGrant(
  db: DbClient,
  ctx: TenantContext,
  input: z.infer<typeof supportDecisionInput>,
): Promise<void> {
  requireOwner(ctx);
  await inTenant(db, ctx, async (tx) => {
    await tx.$queryRaw`SELECT id FROM support_access_grant WHERE id = ${input.grantId}::uuid FOR UPDATE`;
    const grant = await tx.supportAccessGrant.findFirst({
      where: { tenantId: ctx.tenantId, id: input.grantId, status: "requested" },
    });
    if (!grant) throw new DomainError("NOT_FOUND");
    const now = ctx.now();
    if (!input.approve) {
      await tx.supportAccessGrant.update({
        where: { id: grant.id },
        data: { status: "rejected", decidedAt: now, decidedByMembershipId: ctx.membershipId },
      });
      await audit(tx, ctx, { action: "support_access.reject", entityType: "support_access_grant", entityId: grant.id });
      return;
    }
    const endsAt = new Date(now.getTime() + grant.durationMinutes * 60_000);
    const existing = await tx.tenantMembership.findFirst({
      where: { tenantId: ctx.tenantId, userId: grant.platformUserId },
      select: { id: true, isSupportGrant: true },
    });
    if (existing && !existing.isSupportGrant) throw new DomainError("BUSINESS_RULE", "errors.support.alreadyMember");
    const membershipId = existing
      ? (
          await tx.tenantMembership.update({
            where: { id: existing.id },
            // A new approval starts afresh: the previous grant's session cut-off no longer applies.
            data: {
              status: "active",
              expiresAt: endsAt,
              sessionsRevokedAt: null,
              updatedBy: ctx.userId,
              version: { increment: 1 },
            },
            select: { id: true },
          })
        ).id
      : (
          await tx.tenantMembership.create({
            data: {
              tenantId: ctx.tenantId,
              userId: grant.platformUserId,
              status: "active",
              isSupportGrant: true,
              expiresAt: endsAt,
              createdBy: ctx.userId,
            },
            select: { id: true },
          })
        ).id;
    await tx.supportAccessGrant.update({
      where: { id: grant.id },
      data: {
        status: "approved",
        decidedAt: now,
        decidedByMembershipId: ctx.membershipId,
        includeSensitive: input.includeSensitive,
        startsAt: now,
        endsAt,
        membershipId,
      },
    });
    await audit(tx, ctx, {
      action: "support_access.approve",
      entityType: "support_access_grant",
      entityId: grant.id,
      changes: { endsAt: [null, endsAt.toISOString()], includeSensitive: [null, input.includeSensitive] },
    });
  });
}

/** Ends an approved grant now: the support member's sessions in this tenant end too. */
export async function revokeSupportGrant(db: DbClient, ctx: TenantContext, grantId: string): Promise<void> {
  requireOwner(ctx);
  await inTenant(db, ctx, async (tx) => {
    const grant = await tx.supportAccessGrant.findFirst({
      where: { tenantId: ctx.tenantId, id: grantId, status: "approved" },
    });
    if (!grant) throw new DomainError("NOT_FOUND");
    const now = ctx.now();
    await tx.supportAccessGrant.update({ where: { id: grant.id }, data: { status: "revoked", revokedAt: now } });
    if (grant.membershipId) {
      await tx.tenantMembership.update({
        where: { id: grant.membershipId },
        data: {
          status: "deactivated",
          sessionsRevokedAt: now,
          expiresAt: now,
          updatedBy: ctx.userId,
          version: { increment: 1 },
        },
      });
      await enqueue(tx, ctx.tenantId, {
        type: "session.revoked",
        payload: { userId: grant.platformUserId, tenantId: ctx.tenantId },
      });
    }
    await audit(tx, ctx, { action: "support_access.revoke", entityType: "support_access_grant", entityId: grant.id });
  });
}
