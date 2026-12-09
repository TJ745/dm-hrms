import "server-only";
import { localDate } from "@dmhr/business-logic";
import { Prisma, type Tx } from "@dmhr/database";
import { type PermissionCode, type Target, can } from "@dmhr/permissions";
import { type TenantContext, allows, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { type Reach, departmentPath, reachOf } from "../organization/scope";
import { settingsOn } from "../organization/settings";

/**
 * Where employees sit, and who may see them (PERMISSIONS §2). An employee's position is their
 * employment record on a date: the record in effect, else the last one that started (an
 * exited employee), else the first one to come (pre-boarding). Scopes, lists and the
 * reporting line all read positions; nothing about an employee's place is stored elsewhere.
 */

/** Business dates for employees are Saudi dates (D3): every company runs on Riyadh time today. */
export const EMPLOYEE_TZ = "Asia/Riyadh";
export const todayOf = (ctx: { now: () => Date }) => localDate(ctx.now(), EMPLOYEE_TZ);
export const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const isoOrNull = (d: Date | null | undefined) => (d ? iso(d) : null);

export type Position = {
  employeeId: string;
  recordId: string;
  periodId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  companyId: string;
  branchId: string;
  departmentId: string;
  teamId: string | null;
  positionId: string | null;
  designationId: string | null;
  gradeId: string | null;
  employeeCategoryId: string | null;
  managerEmployeeId: string | null;
  employmentType: string;
  workCalendarId: string | null;
};

type PositionRow = Omit<Position, "effectiveFrom" | "effectiveTo"> & { effectiveFrom: Date; effectiveTo: Date | null };

/** SQL: the position record per employee on `on` (see above). Used as a subquery. */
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

/** Positions of the given employees on a date (default today). */
export async function positionsOf(
  tx: Tx,
  tenantId: string,
  employeeIds: readonly string[],
  on: string,
): Promise<Map<string, Position>> {
  if (employeeIds.length === 0) return new Map();
  const rows = await tx.$queryRaw<PositionRow[]>`
    SELECT DISTINCT ON (r.employee_id)
           r.employee_id::text AS "employeeId", r.id::text AS "recordId", r.period_id::text AS "periodId",
           r.effective_from AS "effectiveFrom", r.effective_to AS "effectiveTo",
           r.company_id::text AS "companyId", r.branch_id::text AS "branchId",
           r.department_id::text AS "departmentId", r.team_id::text AS "teamId",
           r.position_id::text AS "positionId", r.designation_id::text AS "designationId",
           r.grade_id::text AS "gradeId", r.employee_category_id::text AS "employeeCategoryId",
           r.manager_employee_id::text AS "managerEmployeeId", r.employment_type::text AS "employmentType",
           r.work_calendar_id::text AS "workCalendarId"
      FROM employment_record r
     WHERE r.tenant_id = ${tenantId}::uuid AND r.employee_id = ANY(${[...employeeIds]}::uuid[])
     ORDER BY r.employee_id,
              (r.effective_from <= ${on}::date) DESC,
              CASE WHEN r.effective_from <= ${on}::date THEN r.effective_from END DESC,
              r.effective_from ASC`;
  return new Map(
    rows.map((r) => [
      r.employeeId,
      { ...r, effectiveFrom: iso(r.effectiveFrom), effectiveTo: isoOrNull(r.effectiveTo) } satisfies Position,
    ]),
  );
}

// ---------------------------------------------------------------------------------------
// Reporting line (PERMISSIONS §2: a recursive CTE over the current manager links)
// ---------------------------------------------------------------------------------------

/**
 * Employees in the member's reporting line today: direct reports, and indirect ones in
 * companies whose reporting-line depth is "all levels" (MODULES N). Exited employees aren't
 * in anyone's line.
 */
export async function reportingLine(tx: Tx, ctx: TenantContext): Promise<Set<string>> {
  if (!ctx.employeeId) return new Set();
  const today = todayOf(ctx);
  const rows = await tx.$queryRaw<{ id: string; companyId: string; depth: number }[]>`
    WITH RECURSIVE pos AS (${positionsSql(ctx.tenantId, today)}),
    down AS (
      SELECT p.employee_id, p.company_id, 1 AS depth FROM pos p
       WHERE p.manager_employee_id = ${ctx.employeeId}::uuid
      UNION
      SELECT p.employee_id, p.company_id, d.depth + 1 FROM pos p
        JOIN down d ON p.manager_employee_id = d.employee_id
       WHERE d.depth < 30
    )
    SELECT d.employee_id::text AS id, d.company_id::text AS "companyId", min(d.depth)::int AS depth
      FROM down d JOIN employee e ON e.tenant_id = ${ctx.tenantId}::uuid AND e.id = d.employee_id
     WHERE e.status <> 'exited' AND e.deleted_at IS NULL AND d.employee_id <> ${ctx.employeeId}::uuid
     GROUP BY 1, 2`;
  const allLevels = new Map<string, boolean>();
  const line = new Set<string>();
  for (const r of rows) {
    if (r.depth === 1) {
      line.add(r.id);
      continue;
    }
    if (!allLevels.has(r.companyId)) allLevels.set(r.companyId, await reportsAllLevels(tx, ctx, r.companyId, today));
    if (allLevels.get(r.companyId)) line.add(r.id);
  }
  return line;
}

async function reportsAllLevels(tx: Tx, ctx: TenantContext, companyId: string, today: string): Promise<boolean> {
  try {
    return (await settingsOn(tx, ctx.tenantId, companyId, "general", today)).reportingLineDepth === "ALL";
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------
// Targets and view levels
// ---------------------------------------------------------------------------------------

export type EmployeeTarget = { target: Target; position: Position | null };

/** The org position of an employee as a permission target (PERMISSIONS §2 step 4). */
export async function employeeTarget(tx: Tx, ctx: TenantContext, employeeId: string): Promise<EmployeeTarget> {
  const position = (await positionsOf(tx, ctx.tenantId, [employeeId], todayOf(ctx))).get(employeeId) ?? null;
  const inReportingLine =
    ctx.employeeId !== null && allows(ctx, "team.employee.view")
      ? (await reportingLine(tx, ctx)).has(employeeId)
      : false;
  const target: Target = {
    companyId: position?.companyId ?? null,
    branchId: position?.branchId ?? null,
    departmentPath: position ? await departmentPath(tx, ctx.tenantId, position.departmentId) : [],
    employeeId,
    inReportingLine,
  };
  return { target, position };
}

/** Holds the permission, and it reaches the target (plan, suspension and scope included). */
export function may(ctx: TenantContext, code: PermissionCode, target: Target): boolean {
  return allows(ctx, code) && can(ctx.access, code, target);
}

/**
 * How much of an employee the member sees (PERMISSIONS §6):
 * - full: employee.view at the employee's position;
 * - self: their own record (D46);
 * - limited: a manager's report (team.employee.view): name, job and place, work contact.
 */
export type ViewLevel = "full" | "self" | "limited";

export function viewLevel(ctx: TenantContext, target: Target): ViewLevel | null {
  if (may(ctx, "employee.view", target)) return "full";
  if (ctx.employeeId !== null && target.employeeId === ctx.employeeId && allows(ctx, "self.profile.view"))
    return "self";
  if (may(ctx, "team.employee.view", target)) return "limited";
  return null;
}

/** Throws like requirePermission when the member can't see the employee at all. */
export function requireView(ctx: TenantContext, target: Target): ViewLevel {
  const level = viewLevel(ctx, target);
  if (level) return level;
  const codes: PermissionCode[] = ["employee.view", "team.employee.view", "self.profile.view"];
  if (codes.some((c) => allows(ctx, c))) throw new DomainError("NOT_FOUND");
  requirePermission(ctx, "employee.view");
  throw new DomainError("FORBIDDEN");
}

/** An employee of this tenant (not soft-deleted), or NOT_FOUND. Locks the row with `lock`. */
export async function findEmployee(tx: Tx, tenantId: string, employeeId: string, lock = false) {
  if (lock) {
    await tx.$queryRaw`SELECT id FROM employee WHERE tenant_id = ${tenantId}::uuid AND id = ${employeeId}::uuid FOR UPDATE`;
  }
  const e = await tx.employee.findFirst({ where: { tenantId, id: employeeId, deletedAt: null } });
  if (!e) throw new DomainError("NOT_FOUND");
  return e;
}

/**
 * Loads an employee and checks `code` at their position (NOT_FOUND outside scope). Returns
 * the row, its target and its current position.
 */
export async function employeeFor(tx: Tx, ctx: TenantContext, employeeId: string, code: PermissionCode, lock = false) {
  requirePermission(ctx, code);
  const employee = await findEmployee(tx, ctx.tenantId, employeeId, lock);
  const t = await employeeTarget(tx, ctx, employee.id);
  requirePermission(ctx, code, t.target);
  return { employee, ...t };
}

// ---------------------------------------------------------------------------------------
// Lists: reach as SQL over a position alias
// ---------------------------------------------------------------------------------------

/** WHERE condition over a position alias `p` (company_id, branch_id, department_id) for a reach. */
export function reachSql(reach: Reach, p = "p"): Prisma.Sql {
  if (reach.all) return Prisma.sql`TRUE`;
  const col = (c: string) => Prisma.raw(`${p}.${c}`);
  return Prisma.sql`(${col("company_id")} = ANY(${reach.companyIds}::uuid[])
    OR ${col("branch_id")} = ANY(${reach.branchIds}::uuid[])
    OR ${col("department_id")} = ANY(${reach.departmentIds}::uuid[]))`;
}

/**
 * Who the member may list (PERMISSIONS §2, "Lists"): employees in reach of `codes`, plus the
 * reporting line when `team` holds. Returns null when the member can list nobody.
 */
export async function listFilter(
  tx: Tx,
  ctx: TenantContext,
  codes: readonly PermissionCode[],
  team?: PermissionCode,
): Promise<{ sql: Prisma.Sql; reach: Reach; reports: Set<string> } | null> {
  const reach = await reachOf(tx, ctx, codes);
  const reports = team && allows(ctx, team) ? await reportingLine(tx, ctx) : new Set<string>();
  const none = !reach.all && reach.companyIds.length + reach.branchIds.length + reach.departmentIds.length === 0;
  if (none && reports.size === 0) return null;
  const parts = [none ? Prisma.sql`FALSE` : reachSql(reach)];
  if (reports.size > 0) parts.push(Prisma.sql`e.id = ANY(${[...reports]}::uuid[])`);
  return { sql: Prisma.sql`(${Prisma.join(parts, " OR ")})`, reach, reports };
}
