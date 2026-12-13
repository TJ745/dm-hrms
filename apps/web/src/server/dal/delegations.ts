import "server-only";
import { localDate } from "@dmhr/business-logic";
import type { DbClient, Tx } from "@dmhr/database";
import { hasPermission } from "@dmhr/permissions";
import type { DelegationInput } from "@dmhr/validation";
import { isWorkflowSubject, subjectInfo } from "@dmhr/workflows";
import { applyDelegation } from "@dmhr/workflows/db";
import { audit } from "../audit";
import { type TenantContext, allows, inTenant, loadAccess, requirePermission } from "../context";
import { DomainError } from "../result";
import { EMPLOYEE_TZ } from "./employees/access";
import { notify } from "./notifications";

/**
 * Delegation (MODULES O; D69). An approver hands their approvals to another active member for
 * a date range, for every request type or some. Tasks assigned in the range go to the delegate
 * (`applyPlan`); the approver's open tasks move when it starts, here if it starts today and
 * otherwise by the worker. Payroll, loans and settlements only go to someone who can already
 * see them. A workflow admin can set one for an absent approver. Revoking stops new tasks
 * going to the delegate; tasks already moved stay with them.
 */

export type DelegationRow = {
  id: string;
  fromMembershipId: string;
  fromName: string;
  toMembershipId: string;
  toName: string;
  startDate: string;
  endDate: string;
  subjectTypes: string[];
  reason: string | null;
  revokedAt: Date | null;
  state: "upcoming" | "active" | "ended" | "revoked";
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (s: string) => new Date(`${s}T00:00:00Z`);

async function rows(tx: Tx, ctx: TenantContext, where: object): Promise<DelegationRow[]> {
  const today = localDate(ctx.now(), EMPLOYEE_TZ);
  const list = await tx.delegation.findMany({
    where: { tenantId: ctx.tenantId, ...where },
    orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
    take: 100,
    select: {
      id: true,
      fromMembershipId: true,
      toMembershipId: true,
      startDate: true,
      endDate: true,
      subjectTypes: true,
      reason: true,
      revokedAt: true,
      from: { select: { user: { select: { name: true } } } },
      to: { select: { user: { select: { name: true } } } },
    },
  });
  return list.map((d) => {
    const start = iso(d.startDate);
    const end = iso(d.endDate);
    return {
      id: d.id,
      fromMembershipId: d.fromMembershipId,
      fromName: d.from.user.name,
      toMembershipId: d.toMembershipId,
      toName: d.to.user.name,
      startDate: start,
      endDate: end,
      subjectTypes: d.subjectTypes,
      reason: d.reason,
      revokedAt: d.revokedAt,
      state: d.revokedAt ? "revoked" : end < today ? "ended" : start > today ? "upcoming" : "active",
    };
  });
}

/** The member's delegations: those they gave and those they hold. */
export async function myDelegations(db: DbClient, ctx: TenantContext) {
  return inTenant(db, ctx, async (tx) => ({
    given: await rows(tx, ctx, { fromMembershipId: ctx.membershipId }),
    received: await rows(tx, ctx, { toMembershipId: ctx.membershipId, revokedAt: null }),
  }));
}

/** Every delegation in the tenant, for workflow admins. */
export async function allDelegations(db: DbClient, ctx: TenantContext): Promise<DelegationRow[]> {
  requirePermission(ctx, "workflow.admin");
  return inTenant(db, ctx, (tx) => rows(tx, ctx, {}));
}

/** Active members a delegation can name (names only). */
export async function delegationMembers(db: DbClient, ctx: TenantContext) {
  if (!allows(ctx, "self.delegation.manage") && !allows(ctx, "workflow.admin")) throw new DomainError("FORBIDDEN");
  const members = await inTenant(db, ctx, (tx) =>
    tx.tenantMembership.findMany({
      where: { tenantId: ctx.tenantId, status: "active", isSupportGrant: false },
      orderBy: { user: { name: "asc" } },
      take: 500,
      select: { id: true, user: { select: { name: true } } },
    }),
  );
  return members.map((m) => ({ id: m.id, name: m.user.name }));
}

export async function createDelegation(
  db: DbClient,
  ctx: TenantContext,
  input: DelegationInput,
): Promise<{ delegationId: string; moved: number }> {
  const from = input.fromMembershipId ?? ctx.membershipId;
  // A workflow admin may set anyone's delegation, their own included.
  if (!allows(ctx, "workflow.admin"))
    requirePermission(ctx, from === ctx.membershipId ? "self.delegation.manage" : "workflow.admin");
  const today = localDate(ctx.now(), EMPLOYEE_TZ);
  if (input.startDate < today) {
    throw new DomainError("VALIDATION", undefined, undefined, { startDate: ["errors.delegation.startPast"] });
  }
  const types = [...new Set(input.subjectTypes)];
  if (types.some((t) => !isWorkflowSubject(t))) {
    throw new DomainError("VALIDATION", undefined, undefined, { subjectTypes: ["errors.validation.invalid"] });
  }
  if (from === input.toMembershipId) {
    throw new DomainError("VALIDATION", undefined, undefined, { toMembershipId: ["errors.delegation.self"] });
  }

  return inTenant(db, ctx, async (tx) => {
    const members = await tx.tenantMembership.findMany({
      where: {
        tenantId: ctx.tenantId,
        id: { in: [from, input.toMembershipId] },
        status: "active",
        isSupportGrant: false,
      },
      select: { id: true, employeeId: true },
    });
    const to = members.find((m) => m.id === input.toMembershipId);
    if (!to || !members.some((m) => m.id === from)) throw new DomainError("NOT_FOUND");

    // D69: a sensitive type chosen by name needs a delegate who can see it somewhere; with
    // "every type", sensitive tasks the delegate can't see simply stay with the approver.
    const access = await loadAccess(tx, to.id, to.employeeId);
    const blocked = types.filter((t) => {
      const code = subjectInfo(t)?.sensitive;
      return code ? !hasPermission(access, code) : false;
    });
    if (blocked.length > 0) {
      throw new DomainError("VALIDATION", undefined, undefined, { subjectTypes: ["errors.delegation.sensitive"] });
    }

    const created = await tx.delegation.create({
      data: {
        tenantId: ctx.tenantId,
        fromMembershipId: from,
        toMembershipId: to.id,
        startDate: day(input.startDate),
        endDate: day(input.endDate),
        subjectTypes: types,
        reason: input.reason ?? null,
        createdBy: ctx.membershipId,
      },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "workflow.delegation.create",
      entityType: "delegation",
      entityId: created.id,
      changes: { from, to: to.id, startDate: input.startDate, endDate: input.endDate, subjectTypes: types },
    });
    const moved =
      input.startDate <= today
        ? await applyDelegation(tx, { tenantId: ctx.tenantId, delegationId: created.id, now: ctx.now(), today, notify })
        : 0;
    await notify(tx, ctx.tenantId, {
      recipientMembershipId: to.id,
      category: "approvals",
      eventCode: "workflow.delegationReceived",
      params: { startDate: input.startDate, endDate: input.endDate },
      entityType: "delegation",
      entityId: created.id,
      linkPath: "/approvals/delegations",
    });
    return { delegationId: created.id, moved };
  });
}

/** Ends a delegation now. Tasks already with the delegate stay; new ones go to the approver. */
export async function revokeDelegation(db: DbClient, ctx: TenantContext, delegationId: string): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const d = await tx.delegation.findFirst({
      where: { tenantId: ctx.tenantId, id: delegationId },
      select: { fromMembershipId: true, revokedAt: true },
    });
    const own = d?.fromMembershipId === ctx.membershipId && allows(ctx, "self.delegation.manage");
    if (!d || (!own && !allows(ctx, "workflow.admin"))) throw new DomainError("NOT_FOUND");
    if (d.revokedAt) return;
    await tx.delegation.updateMany({
      where: { tenantId: ctx.tenantId, id: delegationId, revokedAt: null },
      data: { revokedAt: ctx.now(), revokedBy: ctx.membershipId, version: { increment: 1 } },
    });
    await audit(tx, ctx, { action: "workflow.delegation.revoke", entityType: "delegation", entityId: delegationId });
  });
}
