import "server-only";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import type {
  LeavePolicyCreateInput,
  LeavePolicyVersionInput,
  PolicyAssignInput,
  leavePolicyUpdateInput,
} from "@dmhr/validation";
import type { z } from "zod";
import { audit, diff } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { addDays } from "@dmhr/business-logic";
import { day, iso, positionsSql, todayOf } from "../employees/access";
import { companyTarget, isUniqueViolation } from "../organization/scope";
import { configCompanies } from "./types";

/**
 * Leave policies (MODULES I, CALCULATIONS §6.1–6.2): how a leave type accrues and carries over.
 * The rules live in dated versions that never change (a change is a new version, like shift
 * versions). Assignments say who a policy applies to: the company, a branch, a grade, an
 * employee category or one employee, with dates; the most specific target wins, then the
 * priority. A version or an assignment that hasn't started can be withdrawn.
 */

export type PolicyVersionView = {
  id: string;
  effectiveFrom: string;
  accrualMethod: "monthly" | "anniversary" | "upfront" | "none";
  steps: { afterYears: number; days: number }[];
  carryForwardCap: number | null;
  carryExpiryMonths: number | null;
  excessAction: "expire" | "encash";
  encashmentAllowed: boolean;
  inEffect: boolean;
  future: boolean;
};

export type PolicyAssignmentView = {
  id: string;
  targetType: "company" | "branch" | "grade" | "category" | "employee";
  targetId: string | null;
  targetNameAr: string;
  targetNameEn: string;
  priority: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  started: boolean;
};

export type PolicyRow = {
  id: string;
  companyId: string;
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeNameAr: string;
  leaveTypeNameEn: string;
  code: string;
  nameAr: string;
  nameEn: string;
  active: boolean;
  version: number;
  current: PolicyVersionView | null;
};

export type PolicyDetail = PolicyRow & { versions: PolicyVersionView[]; assignments: PolicyAssignmentView[] };

type VersionRecord = Prisma.LeavePolicyVersionGetPayload<object>;

function versionView(v: VersionRecord, today: string, currentId: string | null): PolicyVersionView {
  return {
    id: v.id,
    effectiveFrom: iso(v.effectiveFrom),
    accrualMethod: v.accrualMethod,
    steps: v.entitlementSteps as PolicyVersionView["steps"],
    carryForwardCap: v.carryForwardCap === null ? null : Number(v.carryForwardCap),
    carryExpiryMonths: v.carryExpiryMonths,
    excessAction: v.excessAction,
    encashmentAllowed: v.encashmentAllowed,
    inEffect: v.id === currentId,
    future: iso(v.effectiveFrom) > today,
  };
}

const currentOf = (versions: readonly VersionRecord[], today: string) =>
  versions.find((v) => iso(v.effectiveFrom) <= today) ?? versions.at(-1) ?? null;

const POLICY_INCLUDE = {
  versions: { orderBy: { effectiveFrom: "desc" } },
  leaveType: { select: { code: true, nameAr: true, nameEn: true } },
} as const satisfies Prisma.LeavePolicyInclude;

type PolicyRecord = Prisma.LeavePolicyGetPayload<{ include: typeof POLICY_INCLUDE }>;

function policyRow(p: PolicyRecord, today: string): PolicyRow {
  const current = currentOf(p.versions, today);
  return {
    id: p.id,
    companyId: p.companyId,
    leaveTypeId: p.leaveTypeId,
    leaveTypeCode: p.leaveType.code,
    leaveTypeNameAr: p.leaveType.nameAr,
    leaveTypeNameEn: p.leaveType.nameEn,
    code: p.code,
    nameAr: p.nameAr,
    nameEn: p.nameEn,
    active: p.active,
    version: p.version,
    current: current ? versionView(current, today, current.id) : null,
  };
}

export async function listLeavePolicies(
  db: DbClient,
  ctx: TenantContext,
  opts: { companyId?: string | null } = {},
): Promise<PolicyRow[]> {
  return inTenant(db, ctx, async (tx) => {
    const companies = await configCompanies(tx, ctx);
    if (opts.companyId && companies && !companies.includes(opts.companyId)) return [];
    const rows = await tx.leavePolicy.findMany({
      where: {
        tenantId: ctx.tenantId,
        ...(opts.companyId ? { companyId: opts.companyId } : companies ? { companyId: { in: companies } } : {}),
      },
      include: POLICY_INCLUDE,
      orderBy: [{ active: "desc" }, { code: "asc" }],
    });
    const today = todayOf(ctx);
    return rows.map((p) => policyRow(p, today));
  });
}

export async function getLeavePolicy(db: DbClient, ctx: TenantContext, policyId: string): Promise<PolicyDetail> {
  return inTenant(db, ctx, async (tx) => {
    const companies = await configCompanies(tx, ctx);
    const p = await tx.leavePolicy.findFirst({
      where: { tenantId: ctx.tenantId, id: policyId },
      include: {
        ...POLICY_INCLUDE,
        assignments: {
          include: {
            branch: { select: { nameAr: true, nameEn: true } },
            grade: { select: { nameAr: true, nameEn: true } },
            category: { select: { nameAr: true, nameEn: true } },
            employee: {
              select: {
                employeeNumber: true,
                firstNameAr: true,
                familyNameAr: true,
                firstNameEn: true,
                familyNameEn: true,
              },
            },
            company: { select: { nameAr: true, nameEn: true } },
          },
          orderBy: [{ effectiveFrom: "desc" }],
        },
      },
    });
    if (!p || (companies && !companies.includes(p.companyId))) throw new DomainError("NOT_FOUND");
    const today = todayOf(ctx);
    const current = currentOf(p.versions, today);
    return {
      ...policyRow(p, today),
      versions: p.versions.map((v) => versionView(v, today, current?.id ?? null)),
      assignments: p.assignments.map((a) => {
        const named =
          a.targetType === "branch"
            ? a.branch
            : a.targetType === "grade"
              ? a.grade
              : a.targetType === "category"
                ? a.category
                : a.targetType === "employee" && a.employee
                  ? {
                      nameAr: `${a.employee.employeeNumber} · ${a.employee.firstNameAr} ${a.employee.familyNameAr}`,
                      nameEn: `${a.employee.employeeNumber} · ${a.employee.firstNameEn} ${a.employee.familyNameEn}`,
                    }
                  : a.company;
        return {
          id: a.id,
          targetType: a.targetType,
          targetId: a.branchId ?? a.gradeId ?? a.employeeCategoryId ?? a.employeeId,
          targetNameAr: named?.nameAr ?? "",
          targetNameEn: named?.nameEn ?? "",
          priority: a.priority,
          effectiveFrom: iso(a.effectiveFrom),
          effectiveTo: a.effectiveTo ? iso(a.effectiveTo) : null,
          started: iso(a.effectiveFrom) <= today,
        };
      }),
    };
  });
}

type VersionFields = Omit<LeavePolicyVersionInput, "policyId">;

function versionData(input: VersionFields) {
  if (input.excessAction === "encash" && !input.encashmentAllowed)
    throw new DomainError("VALIDATION", undefined, undefined, { excessAction: ["errors.leave.encashNotAllowed"] });
  return {
    effectiveFrom: day(input.effectiveFrom),
    accrualMethod: input.accrualMethod,
    entitlementSteps: [...input.steps].sort((a, b) => a.afterYears - b.afterYears) as unknown as Prisma.InputJsonValue,
    carryForwardCap: input.carryForwardCap,
    carryExpiryMonths: input.carryExpiryMonths,
    excessAction: input.excessAction,
    encashmentAllowed: input.encashmentAllowed,
  };
}

const describeVersion = (input: VersionFields) => ({
  effectiveFrom: input.effectiveFrom,
  accrualMethod: input.accrualMethod,
  steps: input.steps.map((s) => `${s.afterYears}y:${s.days}`).join(", "),
  carryForwardCap: input.carryForwardCap,
  carryExpiryMonths: input.carryExpiryMonths,
  excessAction: input.excessAction,
  encashmentAllowed: input.encashmentAllowed,
});

/** A trigger refused the version: the reason goes on the date field. */
function versionError(error: unknown): never {
  if (isUniqueViolation(error))
    throw new DomainError("CONFLICT", "errors.leave.versionExists", undefined, {
      effectiveFrom: ["errors.leave.versionExists"],
    });
  if (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientUnknownRequestError
  ) {
    if (String(error.message).includes("cannot start in the past"))
      throw new DomainError("VALIDATION", undefined, undefined, { effectiveFrom: ["errors.leave.versionInPast"] });
  }
  throw error;
}

export async function createLeavePolicy(
  db: DbClient,
  ctx: TenantContext,
  input: LeavePolicyCreateInput,
): Promise<{ id: string }> {
  requirePermission(ctx, "leave.policy.manage", companyTarget(input.companyId));
  return inTenant(db, ctx, async (tx) => {
    const type = await tx.leaveType.findFirst({
      where: { tenantId: ctx.tenantId, id: input.leaveTypeId, companyId: input.companyId },
    });
    if (!type) throw new DomainError("NOT_FOUND");
    if (!type.usesBalance) throw new DomainError("BUSINESS_RULE", "errors.leave.policyNeedsBalance");
    const data = versionData(input);
    let id: string;
    try {
      ({ id } = await tx.leavePolicy.create({
        data: {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          leaveTypeId: input.leaveTypeId,
          code: input.code,
          nameAr: input.nameAr,
          nameEn: input.nameEn,
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
        select: { id: true },
      }));
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
      throw error;
    }
    try {
      await tx.leavePolicyVersion.create({
        data: { tenantId: ctx.tenantId, policyId: id, ...data, createdBy: ctx.userId },
      });
    } catch (error) {
      versionError(error);
    }
    await audit(tx, ctx, {
      action: "leave_policy.create",
      entityType: "leave_policy",
      entityId: id,
      changes: { code: input.code, leaveType: type.code, ...describeVersion(input) },
    });
    return { id };
  });
}

async function policyForManage(tx: Tx, ctx: TenantContext, policyId: string) {
  requirePermission(ctx, "leave.policy.manage");
  await tx.$queryRaw`SELECT id FROM leave_policy WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${policyId}::uuid FOR UPDATE`;
  const p = await tx.leavePolicy.findFirst({ where: { tenantId: ctx.tenantId, id: policyId } });
  if (!p) throw new DomainError("NOT_FOUND");
  requirePermission(ctx, "leave.policy.manage", companyTarget(p.companyId));
  return p;
}

export async function updateLeavePolicy(
  db: DbClient,
  ctx: TenantContext,
  input: z.infer<typeof leavePolicyUpdateInput>,
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const p = await policyForManage(tx, ctx, input.policyId);
    if (input.expectedVersion !== undefined && input.expectedVersion !== p.version) throw new DomainError("CONFLICT");
    const next = { nameAr: input.nameAr, nameEn: input.nameEn, active: input.active };
    const changes = diff({ nameAr: p.nameAr, nameEn: p.nameEn, active: p.active }, next);
    if (Object.keys(changes).length === 0) return;
    await tx.leavePolicy.update({
      where: { id: p.id },
      data: { ...next, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, { action: "leave_policy.update", entityType: "leave_policy", entityId: p.id, changes });
  });
}

/** New rules from a date, today or later. Accrual already posted stays as it is. */
export async function addLeavePolicyVersion(
  db: DbClient,
  ctx: TenantContext,
  input: LeavePolicyVersionInput,
): Promise<{ id: string }> {
  return inTenant(db, ctx, async (tx) => {
    const p = await policyForManage(tx, ctx, input.policyId);
    if (input.effectiveFrom < todayOf(ctx))
      throw new DomainError("VALIDATION", undefined, undefined, { effectiveFrom: ["errors.leave.versionInPast"] });
    const data = versionData(input);
    let id = "";
    try {
      ({ id } = await tx.leavePolicyVersion.create({
        data: { tenantId: ctx.tenantId, policyId: p.id, ...data, createdBy: ctx.userId },
        select: { id: true },
      }));
    } catch (error) {
      versionError(error);
    }
    await tx.leavePolicy.update({ where: { id: p.id }, data: { updatedBy: ctx.userId, version: { increment: 1 } } });
    await audit(tx, ctx, {
      action: "leave_policy.version_add",
      entityType: "leave_policy",
      entityId: p.id,
      changes: { versionId: id, ...describeVersion(input) },
    });
    return { id };
  });
}

export async function deleteLeavePolicyVersion(db: DbClient, ctx: TenantContext, versionId: string): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const v = await tx.leavePolicyVersion.findFirst({ where: { tenantId: ctx.tenantId, id: versionId } });
    if (!v) throw new DomainError("NOT_FOUND");
    const p = await policyForManage(tx, ctx, v.policyId);
    if (iso(v.effectiveFrom) <= todayOf(ctx)) throw new DomainError("BUSINESS_RULE", "errors.leave.versionStarted");
    if ((await tx.leavePolicyVersion.count({ where: { tenantId: ctx.tenantId, policyId: p.id } })) <= 1)
      throw new DomainError("BUSINESS_RULE", "errors.leave.lastVersion");
    await tx.leavePolicyVersion.delete({ where: { id: v.id } });
    await tx.leavePolicy.update({ where: { id: p.id }, data: { updatedBy: ctx.userId, version: { increment: 1 } } });
    await audit(tx, ctx, {
      action: "leave_policy.version_delete",
      entityType: "leave_policy",
      entityId: p.id,
      changes: { versionId: v.id, effectiveFrom: iso(v.effectiveFrom) },
    });
  });
}

/** The target must belong to the policy's company (the foreign keys say so too). */
async function targetColumns(tx: Tx, ctx: TenantContext, companyId: string, input: PolicyAssignInput) {
  const id = input.targetId;
  const none = { branchId: null, gradeId: null, employeeCategoryId: null, employeeId: null };
  const missing = () =>
    new DomainError("VALIDATION", undefined, undefined, { targetId: ["errors.validation.leaveTarget"] });
  switch (input.targetType) {
    case "company":
      return none;
    case "branch":
      if (!(await tx.branch.count({ where: { tenantId: ctx.tenantId, companyId, id: id! } }))) throw missing();
      return { ...none, branchId: id };
    case "grade":
      if (!(await tx.grade.count({ where: { tenantId: ctx.tenantId, companyId, id: id! } }))) throw missing();
      return { ...none, gradeId: id };
    case "category":
      if (!(await tx.employeeCategory.count({ where: { tenantId: ctx.tenantId, companyId, id: id! } })))
        throw missing();
      return { ...none, employeeCategoryId: id };
    case "employee":
      if (
        !(await tx.employmentRecord.count({ where: { tenantId: ctx.tenantId, companyId, employeeId: id! } })) ||
        !(await tx.employee.count({ where: { tenantId: ctx.tenantId, id: id!, deletedAt: null } }))
      )
        throw missing();
      return { ...none, employeeId: id };
  }
}

export async function assignLeavePolicy(
  db: DbClient,
  ctx: TenantContext,
  input: PolicyAssignInput,
): Promise<{ id: string }> {
  return inTenant(db, ctx, async (tx) => {
    const p = await policyForManage(tx, ctx, input.policyId);
    if (!p.active) throw new DomainError("BUSINESS_RULE", "errors.leave.policyInactive");
    const cols = await targetColumns(tx, ctx, p.companyId, input);
    // One policy per leave type, target and priority on any date (backed by an exclusion constraint).
    const clash = await tx.leavePolicyAssignment.count({
      where: {
        tenantId: ctx.tenantId,
        leaveTypeId: p.leaveTypeId,
        companyId: p.companyId,
        targetType: input.targetType,
        ...cols,
        priority: input.priority,
        ...(input.effectiveTo ? { effectiveFrom: { lt: day(input.effectiveTo) } } : {}),
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: day(input.effectiveFrom) } }],
      },
    });
    if (clash > 0)
      throw new DomainError("CONFLICT", "errors.leave.assignmentOverlap", undefined, {
        effectiveFrom: ["errors.leave.assignmentOverlap"],
      });
    let id: string;
    try {
      ({ id } = await tx.leavePolicyAssignment.create({
        data: {
          tenantId: ctx.tenantId,
          policyId: p.id,
          leaveTypeId: p.leaveTypeId,
          companyId: p.companyId,
          targetType: input.targetType,
          ...cols,
          priority: input.priority,
          effectiveFrom: day(input.effectiveFrom),
          effectiveTo: input.effectiveTo ? day(input.effectiveTo) : null,
          createdBy: ctx.userId,
        },
        select: { id: true },
      }));
    } catch (error) {
      if (isExclusionViolation(error))
        throw new DomainError("CONFLICT", "errors.leave.assignmentOverlap", undefined, {
          effectiveFrom: ["errors.leave.assignmentOverlap"],
        });
      throw error;
    }
    await audit(tx, ctx, {
      action: "leave_policy.assign",
      entityType: "leave_policy",
      entityId: p.id,
      changes: {
        assignmentId: id,
        targetType: input.targetType,
        targetId: input.targetId,
        priority: input.priority,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo,
      },
    });
    return { id };
  });
}

/**
 * Removes an assignment that hasn't started; one that has is ended today instead (its last day
 * is today), so the accrual it already gave stays explained.
 */
export async function endLeavePolicyAssignment(db: DbClient, ctx: TenantContext, assignmentId: string): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const a = await tx.leavePolicyAssignment.findFirst({ where: { tenantId: ctx.tenantId, id: assignmentId } });
    if (!a) throw new DomainError("NOT_FOUND");
    const p = await policyForManage(tx, ctx, a.policyId);
    const today = todayOf(ctx);
    const tomorrow = addDays(today, 1);
    if (iso(a.effectiveFrom) > today) {
      await tx.leavePolicyAssignment.delete({ where: { id: a.id } });
    } else if (a.effectiveTo === null || iso(a.effectiveTo) > tomorrow) {
      await tx.leavePolicyAssignment.update({ where: { id: a.id }, data: { effectiveTo: day(tomorrow) } });
    } else {
      throw new DomainError("BUSINESS_RULE", "errors.leave.assignmentEnded");
    }
    await audit(tx, ctx, {
      action: "leave_policy.unassign",
      entityType: "leave_policy",
      entityId: p.id,
      changes: { assignmentId: a.id, targetType: a.targetType, effectiveFrom: iso(a.effectiveFrom) },
    });
  });
}

function isExclusionViolation(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return text.includes("23P01") || text.includes("exclusion constraint") || text.includes("no_overlap");
}

export type TargetOption = { id: string; nameAr: string; nameEn: string };
export type PolicyTargetOptions = {
  branch: TargetOption[];
  grade: TargetOption[];
  category: TargetOption[];
  employee: TargetOption[];
};

/**
 * What a policy can be assigned to: the active branches, grades and employee categories of its
 * company, and the employees working there today (at most 1000, by number).
 */
export async function policyTargetOptions(
  db: DbClient,
  ctx: TenantContext,
  policyId: string,
): Promise<PolicyTargetOptions> {
  requirePermission(ctx, "leave.policy.manage");
  return inTenant(db, ctx, async (tx) => {
    const p = await tx.leavePolicy.findFirst({ where: { tenantId: ctx.tenantId, id: policyId } });
    if (!p) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, "leave.policy.manage", companyTarget(p.companyId));
    const where = { tenantId: ctx.tenantId, companyId: p.companyId, active: true };
    const sel = { id: true, code: true, nameAr: true, nameEn: true } as const;
    const coded = (rows: { id: string; code: string; nameAr: string; nameEn: string }[]) =>
      rows.map((r) => ({ id: r.id, nameAr: `${r.nameAr} (${r.code})`, nameEn: `${r.nameEn} (${r.code})` }));
    const [branches, grades, categories, employees] = await Promise.all([
      tx.branch.findMany({ where, select: sel, orderBy: { code: "asc" } }),
      tx.grade.findMany({ where, select: sel, orderBy: { rank: "asc" } }),
      tx.employeeCategory.findMany({ where, select: sel, orderBy: { code: "asc" } }),
      tx.$queryRaw<TargetOption[]>`
        WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))})
        SELECT e.id::text AS id,
               e.employee_number || ' · ' || concat_ws(' ', e.first_name_ar, e.family_name_ar) AS "nameAr",
               e.employee_number || ' · ' || concat_ws(' ', e.first_name_en, e.family_name_en) AS "nameEn"
          FROM employee e JOIN p ON p.employee_id = e.id
         WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.deleted_at IS NULL AND p.company_id = ${p.companyId}::uuid
         ORDER BY e.employee_number
         LIMIT 1000`,
    ]);
    return { branch: coded(branches), grade: coded(grades), category: coded(categories), employee: employees };
  });
}
