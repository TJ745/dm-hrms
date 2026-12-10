import {
  type EntitlementStep,
  type ExcessAction,
  type LeaveYear,
  type LeaveYearBasis,
  type Service,
  Decimal,
  leaveYearOf,
} from "@dmhr/business-logic";
import type { Tx } from "@dmhr/database";
import { type LeaveSettings, SETTINGS_DEFAULTS, parseSettings } from "@dmhr/validation";

/**
 * What the leave calculations need to know about one employee and one leave type: their
 * service, where they work on each date, the company's leave settings (leave year, negative
 * balances) and the policies that may apply (MODULES I, CALCULATIONS §6).
 *
 * Every query names the tenant: this runs both in the app (row-level security on) and in the
 * worker (platform role, no row-level security).
 */

const iso = (d: Date) => d.toISOString().slice(0, 10);

export type LeavePosition = {
  from: string;
  companyId: string;
  branchId: string;
  gradeId: string | null;
  categoryId: string | null;
};

export type LeaveEmployee = {
  tenantId: string;
  employeeId: string;
  gender: "male" | "female";
  /** The latest employment period: leave years and entitlement steps count from its hire date. */
  service: Service | null;
  /** The latest period's probation end, for the probation extension by leave days. */
  probationEndDate: string | null;
  periodId: string | null;
  positions: LeavePosition[];
  settings: { companyId: string; from: string; settings: LeaveSettings }[];
};

export async function loadLeaveEmployee(tx: Tx, tenantId: string, employeeId: string): Promise<LeaveEmployee | null> {
  const employee = await tx.employee.findFirst({
    where: { tenantId, id: employeeId, deletedAt: null },
    select: { gender: true },
  });
  if (!employee) return null;
  const [periods, records] = await Promise.all([
    tx.employmentPeriod.findMany({
      where: { tenantId, employeeId },
      select: { id: true, hireDate: true, exitDate: true, lastWorkingDay: true, probationEndDate: true },
      orderBy: { hireDate: "desc" },
      take: 1,
    }),
    tx.employmentRecord.findMany({
      where: { tenantId, employeeId },
      select: { effectiveFrom: true, companyId: true, branchId: true, gradeId: true, employeeCategoryId: true },
      orderBy: { effectiveFrom: "asc" },
    }),
  ]);
  const companyIds = [...new Set(records.map((r) => r.companyId))];
  const settingRows = await tx.companySettingVersion.findMany({
    where: { tenantId, companyId: { in: companyIds }, area: "leave" },
    select: { companyId: true, effectiveFrom: true, settings: true },
    orderBy: { effectiveFrom: "desc" },
  });
  const period = periods[0];
  const last = period ? (period.lastWorkingDay ?? period.exitDate) : null;
  return {
    tenantId,
    employeeId,
    gender: employee.gender,
    service: period ? { hireDate: iso(period.hireDate), lastDay: last ? iso(last) : null } : null,
    probationEndDate: period?.probationEndDate ? iso(period.probationEndDate) : null,
    periodId: period?.id ?? null,
    positions: records.map((r) => ({
      from: iso(r.effectiveFrom),
      companyId: r.companyId,
      branchId: r.branchId,
      gradeId: r.gradeId,
      categoryId: r.employeeCategoryId,
    })),
    settings: settingRows.map((s) => ({
      companyId: s.companyId,
      from: iso(s.effectiveFrom),
      settings: parseSettings("leave", s.settings),
    })),
  };
}

/** Where the employee works on a date (the planner's rule: the latest record started by then). */
export function positionOn(emp: LeaveEmployee, date: string): LeavePosition | null {
  let started: LeavePosition | null = null;
  for (const p of emp.positions) if (p.from <= date) started = p;
  return started ?? emp.positions[0] ?? null;
}

/** The company's leave settings on a date. */
export function leaveSettingsOn(emp: LeaveEmployee, date: string): LeaveSettings {
  const companyId = positionOn(emp, date)?.companyId;
  const row = emp.settings.find((s) => s.companyId === companyId && s.from <= date);
  return row?.settings ?? SETTINGS_DEFAULTS.leave;
}

export function basisOn(emp: LeaveEmployee, date: string): LeaveYearBasis {
  return leaveSettingsOn(emp, date).leaveYear;
}

/** The leave year a date falls in; null without an employment period. */
export function yearOf(emp: LeaveEmployee, date: string): LeaveYear | null {
  if (!emp.service) return null;
  return leaveYearOf(date, basisOn(emp, date), emp.service.hireDate);
}

/** How far below zero a day-based balance may go on a date (0: not at all). */
export function negativeLimitOn(emp: LeaveEmployee, date: string): Decimal {
  const s = leaveSettingsOn(emp, date);
  return new Decimal(s.allowNegativeBalance ? s.negativeBalanceLimitDays : 0);
}

export function employedOn(emp: LeaveEmployee, date: string): boolean {
  const s = emp.service;
  return s !== null && date >= s.hireDate && (s.lastDay === null || date <= s.lastDay);
}

// --- Policies -------------------------------------------------------------------------------

export type PolicyTarget = "company" | "branch" | "grade" | "category" | "employee";

type Assignment = {
  id: string;
  policyId: string;
  companyId: string;
  targetType: PolicyTarget;
  branchId: string | null;
  gradeId: string | null;
  categoryId: string | null;
  employeeId: string | null;
  priority: number;
  from: string;
  /** Exclusive. */
  to: string | null;
};

export type PolicyVersion = {
  id: string;
  policyId: string;
  effectiveFrom: string;
  accrualMethod: "monthly" | "anniversary" | "upfront" | "none";
  steps: EntitlementStep[];
  carryForwardCap: Decimal | null;
  carryExpiryMonths: number | null;
  excessAction: ExcessAction;
  encashmentAllowed: boolean;
};

export type LeavePolicies = { assignments: Assignment[]; versions: PolicyVersion[] };

/** The active policies of a leave type, their assignments and versions. */
export async function loadPolicies(tx: Tx, tenantId: string, leaveTypeId: string): Promise<LeavePolicies> {
  const policies = await tx.leavePolicy.findMany({
    where: { tenantId, leaveTypeId, active: true },
    select: {
      id: true,
      assignments: true,
      versions: { orderBy: { effectiveFrom: "desc" } },
    },
  });
  const assignments: Assignment[] = [];
  const versions: PolicyVersion[] = [];
  for (const p of policies) {
    for (const a of p.assignments) {
      assignments.push({
        id: a.id,
        policyId: a.policyId,
        companyId: a.companyId,
        targetType: a.targetType,
        branchId: a.branchId,
        gradeId: a.gradeId,
        categoryId: a.employeeCategoryId,
        employeeId: a.employeeId,
        priority: a.priority,
        from: iso(a.effectiveFrom),
        to: a.effectiveTo ? iso(a.effectiveTo) : null,
      });
    }
    for (const v of p.versions) {
      versions.push({
        id: v.id,
        policyId: v.policyId,
        effectiveFrom: iso(v.effectiveFrom),
        accrualMethod: v.accrualMethod,
        steps: v.entitlementSteps as EntitlementStep[],
        carryForwardCap: v.carryForwardCap === null ? null : new Decimal(v.carryForwardCap.toString()),
        carryExpiryMonths: v.carryExpiryMonths,
        excessAction: v.excessAction,
        encashmentAllowed: v.encashmentAllowed,
      });
    }
  }
  return { assignments, versions };
}

/** The most specific target wins (employee, category, grade, branch, company), then the priority. */
export const TARGET_RANK: Record<PolicyTarget, number> = { company: 1, branch: 2, grade: 3, category: 4, employee: 5 };

function matches(a: Assignment, emp: LeaveEmployee, pos: LeavePosition): boolean {
  if (a.companyId !== pos.companyId) return false;
  switch (a.targetType) {
    case "company":
      return true;
    case "branch":
      return a.branchId === pos.branchId;
    case "grade":
      return a.gradeId !== null && a.gradeId === pos.gradeId;
    case "category":
      return a.categoryId !== null && a.categoryId === pos.categoryId;
    case "employee":
      return a.employeeId === emp.employeeId;
  }
}

/** The assignment that applies to the employee on a date, or null. */
export function assignmentOn(emp: LeaveEmployee, policies: LeavePolicies, date: string): Assignment | null {
  const pos = positionOn(emp, date);
  if (!pos) return null;
  let best: Assignment | null = null;
  for (const a of policies.assignments) {
    if (a.from > date || (a.to !== null && a.to <= date) || !matches(a, emp, pos)) continue;
    if (
      !best ||
      TARGET_RANK[a.targetType] > TARGET_RANK[best.targetType] ||
      (a.targetType === best.targetType && a.priority > best.priority)
    )
      best = a;
  }
  return best;
}

/** The policy version that applies to the employee on a date, or null (no policy: no accrual). */
export function policyOn(emp: LeaveEmployee, policies: LeavePolicies, date: string): PolicyVersion | null {
  const a = assignmentOn(emp, policies, date);
  if (!a) return null;
  return policies.versions.find((v) => v.policyId === a.policyId && v.effectiveFrom <= date) ?? null;
}

/** The first date any assignment of the type starts: accrual can't start before it. */
export function firstAssignmentDate(policies: LeavePolicies): string | null {
  let first: string | null = null;
  for (const a of policies.assignments) if (first === null || a.from < first) first = a.from;
  return first;
}
