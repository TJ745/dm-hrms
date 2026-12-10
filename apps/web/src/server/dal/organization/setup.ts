import "server-only";
import { localDate } from "@dmhr/business-logic";
import type { DbClient } from "@dmhr/database";
import { can } from "@dmhr/permissions";
import type { SetupStep } from "@dmhr/validation";
import { audit } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";

export type SetupStatus = {
  /** Owners land in the wizard while the tenant has no company (D42). */
  needsCompany: boolean;
  done: Record<SetupStep, boolean>;
  /** The home page checklist was hidden. */
  dismissed: boolean;
  /** Whether this member sees the checklist and the wizard at all. */
  canSetUp: boolean;
};

/**
 * The checklist and the wizard are for those who can set up the whole account: owners and
 * members holding `company.profile.manage` tenant-wide.
 */
export function canSetUp(ctx: TenantContext): boolean {
  return ctx.isOwner || (allows(ctx, "company.profile.manage") && can(ctx.access, "company.profile.manage", {}));
}

/** Onboarding progress (D42), read from what exists rather than stored. */
export async function setupStatus(db: DbClient, ctx: TenantContext): Promise<SetupStatus> {
  const allowed = canSetUp(ctx);
  return inTenant(db, ctx, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({
      where: { id: ctx.tenantId },
      select: { setupDismissedAt: true },
    });
    const company = await tx.company.findFirst({
      where: { tenantId: ctx.tenantId },
      select: { timezone: true },
      orderBy: { createdAt: "asc" },
    });
    if (!company) {
      return {
        needsCompany: true,
        done: { company: false, branches: false, departments: false, leave: false, holidays: false, admins: false },
        dismissed: tenant.setupDismissedAt !== null,
        canSetUp: allowed,
      };
    }
    const year = localDate(ctx.now(), company.timezone).slice(0, 4);
    const branches = await tx.branch.count({ where: { tenantId: ctx.tenantId } });
    const departments = await tx.department.count({ where: { tenantId: ctx.tenantId } });
    const holidays = await tx.holiday.count({
      where: {
        tenantId: ctx.tenantId,
        dateFrom: { gte: new Date(`${year}-01-01T00:00:00Z`), lte: new Date(`${year}-12-31T00:00:00Z`) },
      },
    });
    // Leave presets (Phase 10) are created with each company; the step shows them for review.
    const leaveTypes = await tx.leaveType.count({ where: { tenantId: ctx.tenantId } });
    const members = await tx.tenantMembership.count({ where: { tenantId: ctx.tenantId, isSupportGrant: false } });
    const invitations = await tx.invitation.count({ where: { tenantId: ctx.tenantId, revokedAt: null } });
    return {
      needsCompany: false,
      done: {
        company: true,
        branches: branches > 0,
        departments: departments > 0,
        leave: leaveTypes > 0,
        holidays: holidays > 0,
        admins: members > 1 || invitations > 0,
      },
      dismissed: tenant.setupDismissedAt !== null,
      canSetUp: allowed,
    };
  });
}

/** Hides or shows the home-page checklist again. */
export async function setSetupDismissed(db: DbClient, ctx: TenantContext, dismissed: boolean): Promise<void> {
  if (!canSetUp(ctx)) requirePermission(ctx, "company.profile.manage", {});
  await inTenant(db, ctx, async (tx) => {
    await tx.tenant.update({
      where: { id: ctx.tenantId },
      data: { setupDismissedAt: dismissed ? ctx.now() : null },
    });
    await audit(tx, ctx, {
      action: dismissed ? "setup.dismiss" : "setup.restore",
      entityType: "tenant",
      entityId: ctx.tenantId,
    });
  });
}
