import "server-only";
import type { DbClient } from "@dmhr/database";
import type { PermissionCode } from "@dmhr/permissions";
import { type TenantContext, allows, inTenant } from "../../context";
import { branchWhere, departmentWhere, reachCompanyIds, reachOf } from "../organization/scope";

type Named = { id: string; nameAr: string; nameEn: string };

export type AttendanceOptions = {
  companies: Named[];
  branches: (Named & { companyId: string })[];
  departments: (Named & { companyId: string })[];
};

/**
 * Companies, branches and departments to filter the board or the schedule grid by, or to
 * assign a schedule to: those in the member's reach for `codes`. A manager who sees only
 * their team (no scoped code) gets none: their list is already their team.
 */
export async function attendanceOptions(
  db: DbClient,
  ctx: TenantContext,
  codes: readonly PermissionCode[],
): Promise<AttendanceOptions> {
  if (!codes.some((c) => allows(ctx, c))) return { companies: [], branches: [], departments: [] };
  return inTenant(db, ctx, async (tx) => {
    const reach = await reachOf(tx, ctx, codes);
    const companyIds = await reachCompanyIds(tx, ctx, reach);
    const sel = { id: true, nameAr: true, nameEn: true } as const;
    const [companies, branches, departments] = await Promise.all([
      tx.company.findMany({
        where: { tenantId: ctx.tenantId, active: true, ...(companyIds === null ? {} : { id: { in: companyIds } }) },
        select: sel,
        orderBy: { createdAt: "asc" },
      }),
      tx.branch.findMany({
        where: { tenantId: ctx.tenantId, active: true, ...branchWhere(reach) },
        select: { ...sel, companyId: true },
        orderBy: { code: "asc" },
      }),
      tx.department.findMany({
        where: { tenantId: ctx.tenantId, active: true, ...departmentWhere(reach) },
        select: { ...sel, companyId: true },
        orderBy: { code: "asc" },
      }),
    ]);
    return { companies, branches, departments };
  });
}
