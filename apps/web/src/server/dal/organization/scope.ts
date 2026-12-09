import "server-only";
import type { Prisma, Tx } from "@dmhr/database";
import { type PermissionCode, type Target, scopeFilter } from "@dmhr/permissions";
import { type TenantContext, allows, requirePermission } from "../../context";
import { DomainError } from "../../result";

/**
 * Where a member's organization permissions reach (PERMISSIONS §2, "Lists"), turned into
 * WHERE clauses. Department scopes are expanded to their sub-departments here, in SQL.
 * `all`: tenant scope. Otherwise the union of the company, branch and department scopes of
 * every assignment granting one of the codes.
 */
export type Reach = { all: true } | { all: false; companyIds: string[]; branchIds: string[]; departmentIds: string[] };

const NOWHERE: Reach = { all: false, companyIds: [], branchIds: [], departmentIds: [] };

export async function reachOf(tx: Tx, ctx: TenantContext, codes: readonly PermissionCode[]): Promise<Reach> {
  const companyIds = new Set<string>();
  const branchIds = new Set<string>();
  const departmentIds = new Set<string>();
  for (const code of codes) {
    if (!allows(ctx, code)) continue;
    const f = scopeFilter(ctx.access, code);
    if (f.kind === "all") return { all: true };
    if (f.kind !== "some") continue;
    f.companyIds.forEach((id) => companyIds.add(id));
    f.branchIds.forEach((id) => branchIds.add(id));
    f.departmentIds.forEach((id) => departmentIds.add(id));
  }
  if (companyIds.size + branchIds.size + departmentIds.size === 0) return NOWHERE;
  return {
    all: false,
    companyIds: [...companyIds],
    branchIds: [...branchIds],
    departmentIds: await departmentSubtree(tx, ctx.tenantId, [...departmentIds]),
  };
}

/** Companies the reach touches at all: its companies, and the companies of its branches and departments. */
export async function reachCompanyIds(tx: Tx, ctx: TenantContext, reach: Reach): Promise<string[] | null> {
  if (reach.all) return null;
  const ids = new Set(reach.companyIds);
  if (reach.branchIds.length > 0) {
    const rows = await tx.branch.findMany({
      where: { tenantId: ctx.tenantId, id: { in: reach.branchIds } },
      select: { companyId: true },
    });
    rows.forEach((r) => ids.add(r.companyId));
  }
  if (reach.departmentIds.length > 0) {
    const rows = await tx.department.findMany({
      where: { tenantId: ctx.tenantId, id: { in: reach.departmentIds } },
      select: { companyId: true },
    });
    rows.forEach((r) => ids.add(r.companyId));
  }
  return [...ids];
}

/** Branches in reach: every branch of a company in scope, and branches in scope themselves. */
export function branchWhere(reach: Reach): Prisma.BranchWhereInput {
  if (reach.all) return {};
  return { OR: [{ companyId: { in: reach.companyIds } }, { id: { in: reach.branchIds } }] };
}

/** Departments in reach: every department of a company in scope, and department subtrees in scope. */
export function departmentWhere(reach: Reach): Prisma.DepartmentWhereInput {
  if (reach.all) return {};
  return { OR: [{ companyId: { in: reach.companyIds } }, { id: { in: reach.departmentIds } }] };
}

/** The department and its ancestors, itself first (a Target's departmentPath). */
export async function departmentPath(tx: Tx, tenantId: string, departmentId: string): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE up AS (
      SELECT id, parent_id, 0 AS depth FROM department
       WHERE tenant_id = ${tenantId}::uuid AND id = ${departmentId}::uuid
      UNION ALL
      SELECT d.id, d.parent_id, up.depth + 1 FROM department d
        JOIN up ON d.id = up.parent_id
       WHERE d.tenant_id = ${tenantId}::uuid AND up.depth < 200
    )
    SELECT id::text AS id FROM up ORDER BY depth`;
  return rows.map((r) => r.id);
}

/** The departments and all their descendants. */
export async function departmentSubtree(tx: Tx, tenantId: string, rootIds: string[]): Promise<string[]> {
  if (rootIds.length === 0) return [];
  const rows = await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE down AS (
      SELECT id, 0 AS depth FROM department
       WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${rootIds}::uuid[])
      UNION ALL
      SELECT d.id, down.depth + 1 FROM department d
        JOIN down ON d.parent_id = down.id
       WHERE d.tenant_id = ${tenantId}::uuid AND down.depth < 200
    )
    SELECT DISTINCT id::text AS id FROM down`;
  return rows.map((r) => r.id);
}

export const companyTarget = (companyId: string): Target => ({ companyId });
export const branchTarget = (b: { companyId: string; id: string }): Target => ({
  companyId: b.companyId,
  branchId: b.id,
});
export async function departmentTarget(tx: Tx, tenantId: string, d: { companyId: string; id: string }) {
  return { companyId: d.companyId, departmentPath: await departmentPath(tx, tenantId, d.id) } satisfies Target;
}

/**
 * Requires one of the codes at the target. Without any of them: FORBIDDEN (or
 * FEATURE_DISABLED when their module is off); held, but not at the target: NOT_FOUND.
 */
export function requireAny(ctx: TenantContext, codes: readonly PermissionCode[], target?: Target): void {
  const held = codes.filter((c) => allows(ctx, c));
  if (held.length === 0) {
    requirePermission(ctx, codes[0]!);
    return;
  }
  if (!target) return;
  for (const code of held) {
    try {
      requirePermission(ctx, code, target);
      return;
    } catch (error) {
      if (!(error instanceof DomainError) || error.code !== "NOT_FOUND") throw error;
    }
  }
  throw new DomainError("NOT_FOUND");
}

/** A company of this tenant, or NOT_FOUND. */
export async function findCompany(tx: Tx, tenantId: string, companyId: string) {
  const company = await tx.company.findFirst({ where: { tenantId, id: companyId } });
  if (!company) throw new DomainError("NOT_FOUND");
  return company;
}

/** Serialises structural changes in one company (department moves, default calendar). */
export async function lockCompany(tx: Tx, tenantId: string, companyId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id::text AS id FROM company WHERE tenant_id = ${tenantId}::uuid AND id = ${companyId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw new DomainError("NOT_FOUND");
}

/** Serialises limit checks in the tenant, so two additions can't both take the last place. */
export async function lockTenant(tx: Tx, tenantId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM tenant WHERE id = ${tenantId}::uuid FOR UPDATE`;
}

/** Unique-violation (P2002) detection for races the pre-checks didn't catch. */
export function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "P2002";
}
