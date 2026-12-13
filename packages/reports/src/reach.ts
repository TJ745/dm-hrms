import { Prisma, type Tx } from "@dmhr/database";
import { type Access, type PermissionCode, hasPermission, scopeFilter } from "@dmhr/permissions";

/**
 * Where a member's organization permissions reach (PERMISSIONS §2, "Lists"), as the web's
 * scope helpers compute it, for callers holding only the member's access: the web's report
 * pages and the worker building an export as the member. Department scopes include their
 * sub-departments.
 */
export type Reach = { all: true } | { all: false; companyIds: string[]; branchIds: string[]; departmentIds: string[] };

export const NOWHERE: Reach = { all: false, companyIds: [], branchIds: [], departmentIds: [] };

export const reachesNothing = (r: Reach) =>
  !r.all && r.companyIds.length + r.branchIds.length + r.departmentIds.length === 0;

export async function reachFor(
  tx: Tx,
  tenantId: string,
  access: Access,
  codes: readonly PermissionCode[],
): Promise<Reach> {
  const companyIds = new Set<string>();
  const branchIds = new Set<string>();
  const departmentIds = new Set<string>();
  for (const code of codes) {
    if (!hasPermission(access, code)) continue;
    const f = scopeFilter(access, code);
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
    departmentIds: await departmentSubtree(tx, tenantId, [...departmentIds]),
  };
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

/** Organization columns of a row: company, branch and department expressions. */
export type OrgCols = { company: Prisma.Sql; branch: Prisma.Sql; department: Prisma.Sql };

export const orgOf = (alias: string): OrgCols => ({
  company: Prisma.raw(`${alias}.company_id`),
  branch: Prisma.raw(`${alias}.branch_id`),
  department: Prisma.raw(`${alias}.department_id`),
});

/** SQL: the row is within the reach. */
export function reachSql(reach: Reach, o: OrgCols): Prisma.Sql {
  if (reach.all) return Prisma.sql`TRUE`;
  return Prisma.sql`(${o.company} = ANY(${reach.companyIds}::uuid[])
    OR ${o.branch} = ANY(${reach.branchIds}::uuid[])
    OR ${o.department} = ANY(${reach.departmentIds}::uuid[]))`;
}

/** SQL: the row is within the organization filter. */
export function filterSql(
  f: { companyId?: string; branchId?: string; departmentIds?: string[] },
  o: OrgCols,
): Prisma.Sql {
  const parts: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (f.companyId) parts.push(Prisma.sql`${o.company} = ${f.companyId}::uuid`);
  if (f.branchId) parts.push(Prisma.sql`${o.branch} = ${f.branchId}::uuid`);
  if (f.departmentIds) parts.push(Prisma.sql`${o.department} = ANY(${f.departmentIds}::uuid[])`);
  return Prisma.join(parts, " AND ");
}

/**
 * SQL: the position record per employee on `on` (the employment record in effect, else the
 * last one that started, else the first to come), as the employee pages place employees.
 */
export function positionsSql(tenantId: string, on: string): Prisma.Sql {
  return Prisma.sql`
    SELECT DISTINCT ON (r.employee_id) r.*
      FROM employment_record r
     WHERE r.tenant_id = ${tenantId}::uuid
     ORDER BY r.employee_id,
              (r.effective_from <= ${on}::date) DESC,
              CASE WHEN r.effective_from <= ${on}::date THEN r.effective_from END DESC,
              r.effective_from ASC`;
}
