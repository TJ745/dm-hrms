import "server-only";
import type { DbClient, Tx } from "@dmhr/database";
import type { DepartmentInput, GradeInput, PositionInput, SimpleOrgInput, TeamInput } from "@dmhr/validation";
import { audit, diff } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import {
  companyTarget,
  departmentPath,
  departmentTarget,
  departmentWhere,
  findCompany,
  isUniqueViolation,
  lockCompany,
  reachOf,
} from "./scope";

const STRUCTURE = "org.structure.manage" as const;

/** Unique-violation races on codes and team names read as "already taken". */
async function guarded<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
    throw error;
  }
}

// ---------------------------------------------------------------------------------------
// Departments
// ---------------------------------------------------------------------------------------

export type DepartmentNode = {
  id: string;
  parentId: string | null;
  code: string;
  nameAr: string;
  nameEn: string;
  active: boolean;
  version: number;
  teams: { id: string; nameAr: string; nameEn: string; active: boolean }[];
  positionCount: number;
};

/**
 * A company's departments in reach, as a flat list the page turns into a tree. A
 * department-scoped member sees their subtree; its parent shows as a root.
 */
export async function listDepartments(
  db: DbClient,
  ctx: TenantContext,
  companyId: string,
  code: "org.structure.view" | "org.chart.view" = "org.structure.view",
): Promise<DepartmentNode[]> {
  requirePermission(ctx, code);
  return inTenant(db, ctx, async (tx) => {
    await findCompany(tx, ctx.tenantId, companyId);
    const reach = await reachOf(tx, ctx, [code]);
    const rows = await tx.department.findMany({
      where: { tenantId: ctx.tenantId, companyId, ...departmentWhere(reach) },
      select: {
        id: true,
        parentId: true,
        code: true,
        nameAr: true,
        nameEn: true,
        active: true,
        version: true,
        teams: { select: { id: true, nameAr: true, nameEn: true, active: true }, orderBy: { nameEn: "asc" } },
        _count: { select: { positions: { where: { active: true } } } },
      },
      orderBy: [{ code: "asc" }],
    });
    const inReach = new Set(rows.map((r) => r.id));
    return rows.map(({ _count, ...d }) => ({
      ...d,
      parentId: d.parentId && inReach.has(d.parentId) ? d.parentId : null,
      positionCount: _count.positions,
    }));
  });
}

/** The org chart (MODULES C): the department tree. Employees join it in Phase 8 (D41). */
export function departmentChart(db: DbClient, ctx: TenantContext, companyId: string) {
  return listDepartments(db, ctx, companyId, "org.chart.view");
}

async function findDepartment(tx: Tx, tenantId: string, id: string) {
  const d = await tx.department.findFirst({ where: { tenantId, id } });
  if (!d) throw new DomainError("NOT_FOUND");
  return d;
}

/** Where a new or moved department goes: under `parentId`, or at the company's top level. */
async function placementTarget(tx: Tx, ctx: TenantContext, companyId: string, parentId: string | null) {
  if (!parentId) return companyTarget(companyId);
  const parent = await findDepartment(tx, ctx.tenantId, parentId);
  if (parent.companyId !== companyId) throw new DomainError("NOT_FOUND");
  if (!parent.active) throw new DomainError("BUSINESS_RULE", "errors.department.parentInactive");
  return departmentTarget(tx, ctx.tenantId, parent);
}

async function assertDepartmentCodeFree(tx: Tx, tenantId: string, companyId: string, code: string) {
  const taken = await tx.department.findFirst({ where: { tenantId, companyId, code }, select: { id: true } });
  if (taken) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
}

export async function saveDepartment(
  db: DbClient,
  ctx: TenantContext,
  input: DepartmentInput,
): Promise<{ departmentId: string }> {
  requirePermission(ctx, STRUCTURE);
  return guarded(
    inTenant(db, ctx, async (tx) => {
      const company = await findCompany(tx, ctx.tenantId, input.companyId);
      const names = { code: input.code, nameAr: input.nameAr, nameEn: input.nameEn };
      if (!input.departmentId) {
        requirePermission(ctx, STRUCTURE, await placementTarget(tx, ctx, company.id, input.parentId));
        if (!company.active) throw new DomainError("BUSINESS_RULE", "errors.company.inactive");
        await assertDepartmentCodeFree(tx, ctx.tenantId, company.id, input.code);
        const created = await tx.department.create({
          data: {
            tenantId: ctx.tenantId,
            companyId: company.id,
            parentId: input.parentId,
            ...names,
            createdBy: ctx.userId,
            updatedBy: ctx.userId,
          },
          select: { id: true },
        });
        await audit(tx, ctx, {
          action: "department.create",
          entityType: "department",
          entityId: created.id,
          changes: { ...names, parentId: input.parentId },
        });
        return { departmentId: created.id };
      }

      const before = await findDepartment(tx, ctx.tenantId, input.departmentId);
      if (before.companyId !== company.id) throw new DomainError("NOT_FOUND");
      requirePermission(ctx, STRUCTURE, await departmentTarget(tx, ctx.tenantId, before));
      if (input.expectedVersion !== undefined && input.expectedVersion !== before.version) {
        throw new DomainError("CONFLICT");
      }
      if (input.code !== before.code) await assertDepartmentCodeFree(tx, ctx.tenantId, company.id, input.code);
      if (input.parentId !== before.parentId) await moveInTx(tx, ctx, before, input.parentId);
      const updated = await tx.department.updateMany({
        where: { tenantId: ctx.tenantId, id: before.id, version: before.version },
        data: { ...names, updatedBy: ctx.userId, version: { increment: 1 } },
      });
      if (updated.count === 0) throw new DomainError("CONFLICT");
      const changes = diff(before as unknown as Record<string, unknown>, names);
      if (Object.keys(changes).length > 0) {
        await audit(tx, ctx, { action: "department.update", entityType: "department", entityId: before.id, changes });
      }
      return { departmentId: before.id };
    }),
  );
}

/**
 * Moves a department (MODULES C). The company row is locked so two moves can't build a cycle
 * between them; the new parent may not be the department or one of its descendants (the
 * department_no_cycle trigger backs this up). The member needs the permission at both the old
 * and the new place. History: the audit log, and from Phase 8 the employees' effective-dated
 * assignments.
 */
async function moveInTx(
  tx: Tx,
  ctx: TenantContext,
  dept: { id: string; companyId: string; parentId: string | null },
  parentId: string | null,
): Promise<void> {
  await lockCompany(tx, ctx.tenantId, dept.companyId);
  requirePermission(ctx, STRUCTURE, await placementTarget(tx, ctx, dept.companyId, parentId));
  if (parentId) {
    const path = await departmentPath(tx, ctx.tenantId, parentId);
    if (path.includes(dept.id)) throw new DomainError("BUSINESS_RULE", "errors.department.cycle");
  }
  await tx.department.update({ where: { id: dept.id }, data: { parentId, updatedBy: ctx.userId } });
  await audit(tx, ctx, {
    action: "department.move",
    entityType: "department",
    entityId: dept.id,
    changes: { parentId: [dept.parentId, parentId] },
  });
}

export async function moveDepartment(
  db: DbClient,
  ctx: TenantContext,
  input: { departmentId: string; parentId: string | null },
): Promise<void> {
  requirePermission(ctx, STRUCTURE);
  await inTenant(db, ctx, async (tx) => {
    const dept = await findDepartment(tx, ctx.tenantId, input.departmentId);
    requirePermission(ctx, STRUCTURE, await departmentTarget(tx, ctx.tenantId, dept));
    if (dept.parentId === input.parentId) return;
    await moveInTx(tx, ctx, dept, input.parentId);
    await tx.department.update({ where: { id: dept.id }, data: { version: { increment: 1 } } });
  });
}

/**
 * Departments are deactivated, never deleted. Deactivating waits until its sub-departments,
 * teams and positions are inactive; reactivating needs an active parent.
 */
export async function setDepartmentActive(
  db: DbClient,
  ctx: TenantContext,
  input: { id: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, STRUCTURE);
  await inTenant(db, ctx, async (tx) => {
    const d = await findDepartment(tx, ctx.tenantId, input.id);
    requirePermission(ctx, STRUCTURE, await departmentTarget(tx, ctx.tenantId, d));
    if (d.active === input.active) return;
    await lockCompany(tx, ctx.tenantId, d.companyId);
    if (input.active) {
      if (d.parentId) {
        const parent = await findDepartment(tx, ctx.tenantId, d.parentId);
        if (!parent.active) throw new DomainError("BUSINESS_RULE", "errors.department.parentInactive");
      }
    } else {
      const children = await tx.department.count({ where: { tenantId: ctx.tenantId, parentId: d.id, active: true } });
      const teams = await tx.team.count({ where: { tenantId: ctx.tenantId, departmentId: d.id, active: true } });
      const positions = await tx.position.count({
        where: { tenantId: ctx.tenantId, departmentId: d.id, active: true },
      });
      if (children + teams + positions > 0) {
        throw new DomainError("BUSINESS_RULE", "errors.department.hasActive", { children, teams, positions });
      }
    }
    await tx.department.update({
      where: { id: d.id },
      data: { active: input.active, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: input.active ? "department.reactivate" : "department.deactivate",
      entityType: "department",
      entityId: d.id,
      changes: { active: [d.active, input.active] },
    });
  });
}

// ---------------------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------------------

export async function saveTeam(db: DbClient, ctx: TenantContext, input: TeamInput): Promise<{ teamId: string }> {
  requirePermission(ctx, STRUCTURE);
  return guarded(
    inTenant(db, ctx, async (tx) => {
      const dept = await findDepartment(tx, ctx.tenantId, input.departmentId);
      requirePermission(ctx, STRUCTURE, await departmentTarget(tx, ctx.tenantId, dept));
      const names = { nameAr: input.nameAr, nameEn: input.nameEn };
      const sameName = await tx.team.findFirst({
        where: {
          tenantId: ctx.tenantId,
          departmentId: dept.id,
          nameEn: input.nameEn,
          ...(input.teamId ? { id: { not: input.teamId } } : {}),
        },
        select: { id: true },
      });
      if (sameName) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
      if (!input.teamId) {
        if (!dept.active) throw new DomainError("BUSINESS_RULE", "errors.department.parentInactive");
        const created = await tx.team.create({
          data: {
            tenantId: ctx.tenantId,
            departmentId: dept.id,
            ...names,
            createdBy: ctx.userId,
            updatedBy: ctx.userId,
          },
          select: { id: true },
        });
        await audit(tx, ctx, { action: "team.create", entityType: "team", entityId: created.id, changes: names });
        return { teamId: created.id };
      }
      const before = await tx.team.findFirst({
        where: { tenantId: ctx.tenantId, id: input.teamId, departmentId: dept.id },
      });
      if (!before) throw new DomainError("NOT_FOUND");
      await tx.team.update({ where: { id: before.id }, data: { ...names, updatedBy: ctx.userId } });
      const changes = diff(before as unknown as Record<string, unknown>, names);
      if (Object.keys(changes).length > 0) {
        await audit(tx, ctx, { action: "team.update", entityType: "team", entityId: before.id, changes });
      }
      return { teamId: before.id };
    }),
  );
}

export async function setTeamActive(
  db: DbClient,
  ctx: TenantContext,
  input: { id: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, STRUCTURE);
  await inTenant(db, ctx, async (tx) => {
    const team = await tx.team.findFirst({
      where: { tenantId: ctx.tenantId, id: input.id },
      include: { department: true },
    });
    if (!team) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, STRUCTURE, await departmentTarget(tx, ctx.tenantId, team.department));
    if (team.active === input.active) return;
    if (input.active && !team.department.active) {
      throw new DomainError("BUSINESS_RULE", "errors.department.parentInactive");
    }
    await tx.team.update({ where: { id: team.id }, data: { active: input.active, updatedBy: ctx.userId } });
    await audit(tx, ctx, {
      action: input.active ? "team.reactivate" : "team.deactivate",
      entityType: "team",
      entityId: team.id,
      changes: { active: [team.active, input.active] },
    });
  });
}

// ---------------------------------------------------------------------------------------
// Jobs: designations, employee categories, grades and positions (company level)
// ---------------------------------------------------------------------------------------

export type JobsCatalog = {
  designations: { id: string; code: string; nameAr: string; nameEn: string; active: boolean }[];
  categories: { id: string; code: string; nameAr: string; nameEn: string; active: boolean }[];
  grades: {
    id: string;
    code: string;
    nameAr: string;
    nameEn: string;
    rank: number;
    salaryMin: string | null;
    salaryMax: string | null;
    currency: string;
    active: boolean;
  }[];
  positions: {
    id: string;
    code: string;
    nameAr: string;
    nameEn: string;
    departmentId: string;
    designationId: string;
    gradeId: string | null;
    headcount: number;
    active: boolean;
  }[];
};

/**
 * The jobs page of a company. Designations, categories and grades belong to the company, so
 * they need the permission at the company; positions also show to department-scoped members.
 */
export async function listJobs(db: DbClient, ctx: TenantContext, companyId: string): Promise<JobsCatalog> {
  requirePermission(ctx, "org.structure.view");
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, companyId);
    const reach = await reachOf(tx, ctx, ["org.structure.view"]);
    const companyWide = reach.all || reach.companyIds.includes(company.id);
    const where = { tenantId: ctx.tenantId, companyId: company.id };
    const order = [{ active: "desc" as const }, { code: "asc" as const }];
    const codeNames = { id: true, code: true, nameAr: true, nameEn: true, active: true } as const;
    const designations = await tx.designation.findMany({ where, select: codeNames, orderBy: order });
    const categories = companyWide
      ? await tx.employeeCategory.findMany({ where, select: codeNames, orderBy: order })
      : [];
    const grades = companyWide
      ? await tx.grade.findMany({ where, orderBy: [{ active: "desc" }, { rank: "asc" }] })
      : [];
    const positions = await tx.position.findMany({
      where: { ...where, ...(companyWide ? {} : { department: departmentWhere(reach) }) },
      orderBy: order,
    });
    return {
      // Department-scoped members pick designations for their positions but can't edit them.
      designations,
      categories,
      grades: grades.map((g) => ({
        id: g.id,
        code: g.code,
        nameAr: g.nameAr,
        nameEn: g.nameEn,
        rank: g.rank,
        salaryMin: g.salaryMin?.toFixed(2) ?? null,
        salaryMax: g.salaryMax?.toFixed(2) ?? null,
        currency: g.currency,
        active: g.active,
      })),
      positions: positions.map((p) => ({
        id: p.id,
        code: p.code,
        nameAr: p.nameAr,
        nameEn: p.nameEn,
        departmentId: p.departmentId,
        designationId: p.designationId,
        gradeId: p.gradeId,
        headcount: p.headcount,
        active: p.active,
      })),
    };
  });
}

type CodeNamed = "designation" | "employeeCategory";

/** Designations and employee categories: a code and two names per company. */
async function saveCodeNamed(
  db: DbClient,
  ctx: TenantContext,
  kind: CodeNamed,
  input: SimpleOrgInput,
): Promise<{ id: string }> {
  requirePermission(ctx, STRUCTURE);
  const entityType = kind === "designation" ? "designation" : "employee_category";
  return guarded(
    inTenant(db, ctx, async (tx) => {
      const company = await findCompany(tx, ctx.tenantId, input.companyId);
      requirePermission(ctx, STRUCTURE, companyTarget(company.id));
      const fields = { code: input.code, nameAr: input.nameAr, nameEn: input.nameEn };
      const where = { tenantId: ctx.tenantId, companyId: company.id };
      const sameCode = { ...where, code: input.code, ...(input.id ? { id: { not: input.id } } : {}) };
      const taken =
        kind === "designation"
          ? await tx.designation.findFirst({ where: sameCode, select: { id: true } })
          : await tx.employeeCategory.findFirst({ where: sameCode, select: { id: true } });
      if (taken) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
      if (!input.id) {
        const data = { ...where, ...fields, createdBy: ctx.userId, updatedBy: ctx.userId };
        const created =
          kind === "designation"
            ? await tx.designation.create({ data, select: { id: true } })
            : await tx.employeeCategory.create({ data, select: { id: true } });
        await audit(tx, ctx, { action: `${entityType}.create`, entityType, entityId: created.id, changes: fields });
        return { id: created.id };
      }
      const before =
        kind === "designation"
          ? await tx.designation.findFirst({ where: { ...where, id: input.id } })
          : await tx.employeeCategory.findFirst({ where: { ...where, id: input.id } });
      if (!before) throw new DomainError("NOT_FOUND");
      const data = { ...fields, updatedBy: ctx.userId };
      if (kind === "designation") await tx.designation.update({ where: { id: before.id }, data });
      else await tx.employeeCategory.update({ where: { id: before.id }, data });
      const changes = diff(before as unknown as Record<string, unknown>, fields);
      if (Object.keys(changes).length > 0) {
        await audit(tx, ctx, { action: `${entityType}.update`, entityType, entityId: before.id, changes });
      }
      return { id: before.id };
    }),
  );
}

export const saveDesignation = (db: DbClient, ctx: TenantContext, input: SimpleOrgInput) =>
  saveCodeNamed(db, ctx, "designation", input);
export const saveEmployeeCategory = (db: DbClient, ctx: TenantContext, input: SimpleOrgInput) =>
  saveCodeNamed(db, ctx, "employeeCategory", input);

/** A designation in use by an active position stays active. */
export async function setDesignationActive(
  db: DbClient,
  ctx: TenantContext,
  input: { id: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, STRUCTURE);
  await inTenant(db, ctx, async (tx) => {
    const d = await tx.designation.findFirst({ where: { tenantId: ctx.tenantId, id: input.id } });
    if (!d) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, STRUCTURE, companyTarget(d.companyId));
    if (d.active === input.active) return;
    if (!input.active) {
      const used = await tx.position.count({ where: { tenantId: ctx.tenantId, designationId: d.id, active: true } });
      if (used > 0) throw new DomainError("BUSINESS_RULE", "errors.org.inUse", { count: used });
    }
    await tx.designation.update({ where: { id: d.id }, data: { active: input.active, updatedBy: ctx.userId } });
    await audit(tx, ctx, {
      action: input.active ? "designation.reactivate" : "designation.deactivate",
      entityType: "designation",
      entityId: d.id,
      changes: { active: [d.active, input.active] },
    });
  });
}

export async function setEmployeeCategoryActive(
  db: DbClient,
  ctx: TenantContext,
  input: { id: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, STRUCTURE);
  await inTenant(db, ctx, async (tx) => {
    const c = await tx.employeeCategory.findFirst({ where: { tenantId: ctx.tenantId, id: input.id } });
    if (!c) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, STRUCTURE, companyTarget(c.companyId));
    if (c.active === input.active) return;
    await tx.employeeCategory.update({ where: { id: c.id }, data: { active: input.active, updatedBy: ctx.userId } });
    await audit(tx, ctx, {
      action: input.active ? "employee_category.reactivate" : "employee_category.deactivate",
      entityType: "employee_category",
      entityId: c.id,
      changes: { active: [c.active, input.active] },
    });
  });
}

/** Grades with an optional salary band (MODULES C): outside the band is a warning, in Phase 8. */
export async function saveGrade(db: DbClient, ctx: TenantContext, input: GradeInput): Promise<{ gradeId: string }> {
  requirePermission(ctx, STRUCTURE);
  return guarded(
    inTenant(db, ctx, async (tx) => {
      const company = await findCompany(tx, ctx.tenantId, input.companyId);
      requirePermission(ctx, STRUCTURE, companyTarget(company.id));
      const fields = {
        code: input.code,
        nameAr: input.nameAr,
        nameEn: input.nameEn,
        rank: input.rank,
        salaryMin: input.salaryMin,
        salaryMax: input.salaryMax,
        currency: company.currency,
      };
      const where = { tenantId: ctx.tenantId, companyId: company.id };
      const taken = await tx.grade.findFirst({
        where: { ...where, code: input.code, ...(input.gradeId ? { id: { not: input.gradeId } } : {}) },
        select: { id: true },
      });
      if (taken) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
      if (!input.gradeId) {
        const created = await tx.grade.create({
          data: { ...where, ...fields, createdBy: ctx.userId, updatedBy: ctx.userId },
          select: { id: true },
        });
        await audit(tx, ctx, { action: "grade.create", entityType: "grade", entityId: created.id, changes: fields });
        return { gradeId: created.id };
      }
      const before = await tx.grade.findFirst({ where: { ...where, id: input.gradeId } });
      if (!before) throw new DomainError("NOT_FOUND");
      await tx.grade.update({ where: { id: before.id }, data: { ...fields, updatedBy: ctx.userId } });
      const changes = diff(
        {
          ...before,
          salaryMin: before.salaryMin?.toFixed(2) ?? null,
          salaryMax: before.salaryMax?.toFixed(2) ?? null,
        } as unknown as Record<string, unknown>,
        {
          ...fields,
          salaryMin: input.salaryMin === null ? null : Number(input.salaryMin).toFixed(2),
          salaryMax: input.salaryMax === null ? null : Number(input.salaryMax).toFixed(2),
        },
      );
      if (Object.keys(changes).length > 0) {
        await audit(tx, ctx, { action: "grade.update", entityType: "grade", entityId: before.id, changes });
      }
      return { gradeId: before.id };
    }),
  );
}

export async function setGradeActive(
  db: DbClient,
  ctx: TenantContext,
  input: { id: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, STRUCTURE);
  await inTenant(db, ctx, async (tx) => {
    const g = await tx.grade.findFirst({ where: { tenantId: ctx.tenantId, id: input.id } });
    if (!g) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, STRUCTURE, companyTarget(g.companyId));
    if (g.active === input.active) return;
    if (!input.active) {
      const used = await tx.position.count({ where: { tenantId: ctx.tenantId, gradeId: g.id, active: true } });
      if (used > 0) throw new DomainError("BUSINESS_RULE", "errors.org.inUse", { count: used });
    }
    await tx.grade.update({ where: { id: g.id }, data: { active: input.active, updatedBy: ctx.userId } });
    await audit(tx, ctx, {
      action: input.active ? "grade.reactivate" : "grade.deactivate",
      entityType: "grade",
      entityId: g.id,
      changes: { active: [g.active, input.active] },
    });
  });
}

/** A position: a designation in a department, at an optional grade, all of the same company. */
export async function savePosition(
  db: DbClient,
  ctx: TenantContext,
  input: PositionInput,
): Promise<{ positionId: string }> {
  requirePermission(ctx, STRUCTURE);
  return guarded(
    inTenant(db, ctx, async (tx) => {
      const company = await findCompany(tx, ctx.tenantId, input.companyId);
      const where = { tenantId: ctx.tenantId, companyId: company.id };
      const dept = await tx.department.findFirst({ where: { ...where, id: input.departmentId } });
      if (!dept) throw new DomainError("NOT_FOUND");
      requirePermission(ctx, STRUCTURE, await departmentTarget(tx, ctx.tenantId, dept));
      const designation = await tx.designation.findFirst({ where: { ...where, id: input.designationId } });
      if (!designation) throw new DomainError("NOT_FOUND");
      const grade = input.gradeId ? await tx.grade.findFirst({ where: { ...where, id: input.gradeId } }) : null;
      if (input.gradeId && !grade) throw new DomainError("NOT_FOUND");
      const fields = {
        code: input.code,
        nameAr: input.nameAr,
        nameEn: input.nameEn,
        departmentId: dept.id,
        designationId: designation.id,
        gradeId: grade?.id ?? null,
        headcount: input.headcount,
      };
      const taken = await tx.position.findFirst({
        where: { ...where, code: input.code, ...(input.positionId ? { id: { not: input.positionId } } : {}) },
        select: { id: true },
      });
      if (taken) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");

      if (!input.positionId) {
        if (!dept.active || !designation.active || (grade && !grade.active)) {
          throw new DomainError("BUSINESS_RULE", "errors.org.inactiveReference");
        }
        const created = await tx.position.create({
          data: { ...where, ...fields, createdBy: ctx.userId, updatedBy: ctx.userId },
          select: { id: true },
        });
        await audit(tx, ctx, {
          action: "position.create",
          entityType: "position",
          entityId: created.id,
          changes: fields,
        });
        return { positionId: created.id };
      }
      const before = await tx.position.findFirst({ where: { ...where, id: input.positionId } });
      if (!before) throw new DomainError("NOT_FOUND");
      // Moving a position to another department needs the permission at both.
      if (before.departmentId !== dept.id) {
        const from = await tx.department.findFirstOrThrow({ where: { ...where, id: before.departmentId } });
        requirePermission(ctx, STRUCTURE, await departmentTarget(tx, ctx.tenantId, from));
      }
      const changedRefs =
        before.departmentId !== fields.departmentId ||
        before.designationId !== fields.designationId ||
        before.gradeId !== fields.gradeId;
      if (changedRefs && (!dept.active || !designation.active || (grade && !grade.active))) {
        throw new DomainError("BUSINESS_RULE", "errors.org.inactiveReference");
      }
      await tx.position.update({ where: { id: before.id }, data: { ...fields, updatedBy: ctx.userId } });
      const changes = diff(before as unknown as Record<string, unknown>, fields);
      if (Object.keys(changes).length > 0) {
        await audit(tx, ctx, { action: "position.update", entityType: "position", entityId: before.id, changes });
      }
      return { positionId: before.id };
    }),
  );
}

export async function setPositionActive(
  db: DbClient,
  ctx: TenantContext,
  input: { id: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, STRUCTURE);
  await inTenant(db, ctx, async (tx) => {
    const p = await tx.position.findFirst({
      where: { tenantId: ctx.tenantId, id: input.id },
      include: { department: true },
    });
    if (!p) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, STRUCTURE, await departmentTarget(tx, ctx.tenantId, p.department));
    if (p.active === input.active) return;
    if (input.active && !p.department.active) throw new DomainError("BUSINESS_RULE", "errors.org.inactiveReference");
    await tx.position.update({ where: { id: p.id }, data: { active: input.active, updatedBy: ctx.userId } });
    await audit(tx, ctx, {
      action: input.active ? "position.reactivate" : "position.deactivate",
      entityType: "position",
      entityId: p.id,
      changes: { active: [p.active, input.active] },
    });
  });
}
