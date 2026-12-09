import "server-only";
import type { DbClient } from "@dmhr/database";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { findCompany, reachCompanyIds, reachOf } from "./scope";

export type ScopeOptions = {
  companies: { id: string; nameAr: string; nameEn: string }[];
  branches: { id: string; companyId: string; code: string; nameAr: string; nameEn: string }[];
  departments: {
    id: string;
    companyId: string;
    parentId: string | null;
    code: string;
    nameAr: string;
    nameEn: string;
  }[];
};

/**
 * Active companies, branches and departments to choose a role's scope from (PERMISSIONS §1),
 * names only. Whether the member may grant at the chosen place is checked on saving (§7.1).
 */
export async function scopeOptions(db: DbClient, ctx: TenantContext): Promise<ScopeOptions> {
  requirePermission(ctx, "role.assign");
  return inTenant(db, ctx, async (tx) => {
    const where = { tenantId: ctx.tenantId, active: true };
    const companies = await tx.company.findMany({
      where,
      select: { id: true, nameAr: true, nameEn: true },
      orderBy: { createdAt: "asc" },
    });
    const branches = await tx.branch.findMany({
      where: { ...where, company: { active: true } },
      select: { id: true, companyId: true, code: true, nameAr: true, nameEn: true },
      orderBy: { code: "asc" },
    });
    const departments = await tx.department.findMany({
      where: { ...where, company: { active: true } },
      select: { id: true, companyId: true, parentId: true, code: true, nameAr: true, nameEn: true },
      orderBy: { code: "asc" },
    });
    return { companies, branches, departments };
  });
}

/**
 * A company's active calendars (names only) for the branch form: branch admins choose a
 * branch's calendar without managing calendars themselves.
 */
export async function calendarOptions(
  db: DbClient,
  ctx: TenantContext,
  companyId: string,
): Promise<{ id: string; nameAr: string; nameEn: string; isDefault: boolean }[]> {
  requirePermission(ctx, "branch.manage");
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, companyId);
    // Any branch.manage reach in the company: a branch admin picks their own branch's calendar.
    const ids = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, ["branch.manage"]));
    if (ids && !ids.includes(company.id)) throw new DomainError("NOT_FOUND");
    return tx.workCalendar.findMany({
      where: { tenantId: ctx.tenantId, companyId: company.id, active: true },
      select: { id: true, nameAr: true, nameEn: true, isDefault: true },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    });
  });
}
