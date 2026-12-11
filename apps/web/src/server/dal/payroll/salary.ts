import "server-only";
import { Decimal } from "@dmhr/business-logic";
import type { DbClient, Tx } from "@dmhr/database";
import type { SalaryInput, SiMemberInput } from "@dmhr/validation";
import { audit } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { day, employeeFor, employeeTarget, findEmployee, iso, may } from "../employees/access";
import { markRunsStale } from "./runs";

/**
 * Employee salaries (MODULES J; D58). `employee.salary.manage` holders record a salary from a
 * date with a reason, without approval; it is audited, and calculated runs of the company become
 * stale. Salaries are never edited: a new one from a later date ends the previous one (the
 * database refuses overlaps). Locked periods keep what they paid; a back-dated change is paid
 * through an adjustment.
 */

export type SalaryView = {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  structureId: string | null;
  reason: string;
  total: string;
  lines: { componentId: string; code: string; nameAr: string; nameEn: string; amount: string }[];
  createdAt: Date;
};

export type PayView = {
  canViewSalary: boolean;
  canManage: boolean;
  canViewPayslips: boolean;
  salaries: SalaryView[];
  si: { registeredOn: string | null; exempt: boolean; nationality: string | null; version: number } | null;
  companyId: string | null;
};

/** An employee's salary history and SI membership (salary view), and whether payslips show. */
export async function getEmployeePay(db: DbClient, ctx: TenantContext, employeeId: string): Promise<PayView> {
  return inTenant(db, ctx, async (tx) => {
    if (!allows(ctx, "employee.salary.view")) requirePermission(ctx, "payroll.view");
    const employee = await findEmployee(tx, ctx.tenantId, employeeId);
    const { target, position } = await employeeTarget(tx, ctx, employeeId);
    const canViewSalary = may(ctx, "employee.salary.view", target);
    const canViewPayslips = may(ctx, "payroll.view", target);
    if (!canViewSalary && !canViewPayslips) throw new DomainError("NOT_FOUND");
    const salaries = canViewSalary
      ? await tx.employeeSalary.findMany({
          where: { tenantId: ctx.tenantId, employeeId },
          include: { lines: true },
          orderBy: { effectiveFrom: "desc" },
        })
      : [];
    const componentIds = [...new Set(salaries.flatMap((s) => s.lines.map((l) => l.componentId)))];
    const components = await tx.salaryComponent.findMany({
      where: { tenantId: ctx.tenantId, id: { in: componentIds } },
      select: { id: true, code: true, nameAr: true, nameEn: true, payslipOrder: true },
    });
    const meta = new Map(components.map((c) => [c.id, c]));
    return {
      canViewSalary,
      canManage: may(ctx, "employee.salary.manage", target),
      canViewPayslips,
      companyId: position?.companyId ?? null,
      si: canViewSalary
        ? {
            registeredOn: employee.siRegisteredOn ? iso(employee.siRegisteredOn) : null,
            exempt: employee.siExempt,
            nationality: employee.nationality,
            version: employee.version,
          }
        : null,
      salaries: salaries.map((s) => ({
        id: s.id,
        effectiveFrom: iso(s.effectiveFrom),
        effectiveTo: s.effectiveTo ? iso(s.effectiveTo) : null,
        structureId: s.structureId,
        reason: s.reason,
        total: s.lines.reduce((t, l) => t.plus(l.amount.toString()), new Decimal(0)).toFixed(2),
        createdAt: s.createdAt,
        lines: s.lines
          .map((l) => {
            const c = meta.get(l.componentId);
            return {
              componentId: l.componentId,
              code: c?.code ?? "",
              nameAr: c?.nameAr ?? "",
              nameEn: c?.nameEn ?? "",
              amount: new Decimal(l.amount.toString()).toFixed(2),
              order: c?.payslipOrder ?? 0,
            };
          })
          .sort((a, b) => a.order - b.order)
          .map(({ order: _order, ...l }) => l),
      })),
    };
  });
}

/**
 * Resolves the lines: a structure's percentage lines are computed here from the amount lines
 * (what the browser sent for them is ignored); other lines are the company's fixed components.
 */
async function resolveLines(tx: Tx, ctx: TenantContext, companyId: string, input: SalaryInput) {
  const components = await tx.salaryComponent.findMany({
    where: { tenantId: ctx.tenantId, companyId, nature: "fixed", active: true },
    select: { id: true },
  });
  const allowed = new Set(components.map((c) => c.id));
  const amounts = new Map(input.lines.map((l) => [l.componentId, new Decimal(l.amount)]));
  if (input.structureId) {
    const structure = await tx.salaryStructure.findFirst({
      where: { tenantId: ctx.tenantId, id: input.structureId, companyId, active: true },
      include: { lines: { orderBy: { position: "asc" } } },
    });
    if (!structure)
      throw new DomainError("VALIDATION", undefined, undefined, { structureId: ["errors.payroll.structure"] });
    for (const l of structure.lines) {
      if (l.calc !== "percent" || !l.ofComponentId || l.percent === null) continue;
      const of = amounts.get(l.ofComponentId);
      if (!of) throw new DomainError("VALIDATION", undefined, undefined, { lines: ["errors.validation.percentOf"] });
      amounts.set(l.componentId, of.times(l.percent.toString()).div(100).toDecimalPlaces(2));
    }
  }
  for (const id of amounts.keys())
    if (!allowed.has(id))
      throw new DomainError("VALIDATION", undefined, undefined, { lines: ["errors.payroll.structureComponent"] });
  return [...amounts.entries()].filter(([, a]) => a.gt(0));
}

export async function setSalary(db: DbClient, ctx: TenantContext, input: SalaryInput): Promise<{ id: string }> {
  return inTenant(db, ctx, async (tx) => {
    const { position } = await employeeFor(tx, ctx, input.employeeId, "employee.salary.manage", true);
    if (!position) throw new DomainError("BUSINESS_RULE", "errors.payroll.notEmployed");
    const lines = await resolveLines(tx, ctx, position.companyId, input);
    if (lines.length === 0)
      throw new DomainError("VALIDATION", undefined, undefined, { lines: ["errors.validation.payLines"] });
    const latest = await tx.employeeSalary.findFirst({
      where: { tenantId: ctx.tenantId, employeeId: input.employeeId },
      orderBy: { effectiveFrom: "desc" },
    });
    if (latest && iso(latest.effectiveFrom) >= input.effectiveFrom)
      throw new DomainError("VALIDATION", undefined, undefined, { effectiveFrom: ["errors.payroll.salaryDate"] });
    if (latest && (latest.effectiveTo === null || iso(latest.effectiveTo) > input.effectiveFrom))
      await tx.employeeSalary.update({ where: { id: latest.id }, data: { effectiveTo: day(input.effectiveFrom) } });
    const salary = await tx.employeeSalary.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId: input.employeeId,
        effectiveFrom: day(input.effectiveFrom),
        structureId: input.structureId ?? null,
        reason: input.reason,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    await tx.employeeSalaryLine.createMany({
      data: lines.map(([componentId, amount]) => ({
        tenantId: ctx.tenantId,
        salaryId: salary.id,
        componentId,
        amount: amount.toFixed(4),
      })),
    });
    await markRunsStale(tx, ctx, position.companyId);
    await audit(tx, ctx, {
      action: "employee_salary.create",
      entityType: "employee",
      entityId: input.employeeId,
      changes: {
        salaryId: salary.id,
        effectiveFrom: input.effectiveFrom,
        reason: input.reason,
        previousEnds: latest ? [latest.effectiveTo ? iso(latest.effectiveTo) : null, input.effectiveFrom] : null,
        lines: JSON.stringify(lines.map(([c, a]) => ({ componentId: c, amount: a.toFixed(2) }))),
      },
    });
    return salary;
  });
}

/** Social-insurance registration date and exemption (CALCULATIONS §8 eligibility). */
export async function setSiMembership(db: DbClient, ctx: TenantContext, input: SiMemberInput): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const { employee, position } = await employeeFor(tx, ctx, input.employeeId, "employee.salary.manage", true);
    const before = {
      siRegisteredOn: employee.siRegisteredOn ? iso(employee.siRegisteredOn) : null,
      siExempt: employee.siExempt,
    };
    const after = { siRegisteredOn: input.siRegisteredOn ?? null, siExempt: input.siExempt };
    if (before.siRegisteredOn === after.siRegisteredOn && before.siExempt === after.siExempt) return;
    await tx.employee.update({
      where: { id: employee.id },
      data: {
        siRegisteredOn: after.siRegisteredOn ? day(after.siRegisteredOn) : null,
        siExempt: after.siExempt,
        updatedBy: ctx.userId,
        version: { increment: 1 },
      },
    });
    if (position) await markRunsStale(tx, ctx, position.companyId);
    await audit(tx, ctx, {
      action: "employee.si_membership",
      entityType: "employee",
      entityId: employee.id,
      changes: {
        siRegisteredOn: [before.siRegisteredOn, after.siRegisteredOn],
        siExempt: [before.siExempt, after.siExempt],
      },
    });
  });
}
