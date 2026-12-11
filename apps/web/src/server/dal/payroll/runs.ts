import "server-only";
import { inputsFingerprint, loadRunHeader, payrollSettingsOn, regularRunEmployees } from "@dmhr/attendance";
import { daysInMonth } from "@dmhr/business-logic";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import type { Step } from "@dmhr/workflows";
import { audit } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { enqueue } from "../../outbox";
import { DomainError } from "../../result";
import { day, iso } from "../employees/access";
import { notify } from "../notifications";
import { companyTarget, findCompany, isUniqueViolation } from "../organization/scope";
import {
  type SubjectDetail,
  cancelInstance,
  ensureDefaultDefinition,
  registerSubject,
  startWorkflow,
} from "../workflow";
import { payrollCompanies } from "./setup";

/**
 * Payroll runs (MODULES J; CALCULATIONS §7.2; D57). The payroll officer creates a run for a
 * company and month, reviews the checklist, asks the worker to calculate it, reviews the
 * register and flags, and submits it; the Finance Approver approves it through the workflow;
 * a `payroll.run.lock` holder locks it. Locking freezes the period's attendance, deducts the
 * loan installments, applies the adjustments and creates the payslips. A locked run is never
 * changed: it is corrected by a reversal run and a replacement (AC3).
 *
 * A run is stale when anything its calculation read has changed since (the engine's
 * fingerprint): it must be calculated again before it is submitted, approved or locked.
 */

export const PAYROLL_RUN_SUBJECT = "payroll_run";
export const REGISTER_PAGE = 100;

type RunRecord = Prisma.PayrollRunGetPayload<{ include: { period: true } }>;

export const periodKey = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}`;

export function periodBounds(period: string): { year: number; month: number; start: string; end: string } {
  const [year, month] = period.split("-").map(Number) as [number, number];
  const start = `${period}-01`;
  return { year, month, start, end: `${period}-${String(daysInMonth(start)).padStart(2, "0")}` };
}

/** The company's period record for a month, created on first use. */
export async function periodRecord(tx: Tx, ctx: TenantContext, companyId: string, period: string) {
  const b = periodBounds(period);
  const where = { tenantId: ctx.tenantId, companyId, year: b.year, month: b.month };
  const found = await tx.payrollPeriod.findFirst({ where });
  if (found) return found;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payroll-period:${companyId}:${period}`}))::text`;
  return (
    (await tx.payrollPeriod.findFirst({ where })) ??
    tx.payrollPeriod.create({ data: { ...where, startDate: day(b.start), endDate: day(b.end) } })
  );
}

async function loadRun(
  tx: Tx,
  ctx: TenantContext,
  runId: string,
  code: "payroll.view" | "payroll.run.process" | "payroll.run.lock",
  lock = false,
) {
  requirePermission(ctx, code);
  if (lock)
    await tx.$queryRaw`SELECT id FROM payroll_run WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${runId}::uuid FOR UPDATE`;
  const run = await tx.payrollRun.findFirst({
    where: { tenantId: ctx.tenantId, id: runId },
    include: { period: true },
  });
  if (!run) throw new DomainError("NOT_FOUND");
  requirePermission(ctx, code, companyTarget(run.companyId));
  return run;
}

const runPeriod = (run: RunRecord) => periodKey(run.period.year, run.period.month);

async function isStale(tx: Tx, run: RunRecord): Promise<boolean> {
  const header = await loadRunHeader(tx, run.tenantId, run.id);
  return !header || (await inputsFingerprint(tx, header)) !== run.fingerprint;
}

/** Calculated runs of a company become stale when a payroll input of theirs changes (D58). */
export async function markRunsStale(
  tx: Tx,
  ctx: TenantContext,
  companyId: string,
  periodIds?: string[],
): Promise<void> {
  await tx.payrollRun.updateMany({
    where: {
      tenantId: ctx.tenantId,
      companyId,
      status: "calculated",
      ...(periodIds ? { periodId: { in: periodIds } } : {}),
    },
    data: { status: "stale", version: { increment: 1 } },
  });
}

/** The run's period is closed for new inputs once its regular run is approved. */
export async function assertPeriodOpen(tx: Tx, ctx: TenantContext, companyId: string, period: string): Promise<void> {
  const b = periodBounds(period);
  const closed = await tx.payrollRun.count({
    where: {
      tenantId: ctx.tenantId,
      companyId,
      type: "regular",
      status: { in: ["approved", "locked", "paid"] },
      period: { year: b.year, month: b.month },
    },
  });
  if (closed > 0) throw new DomainError("BUSINESS_RULE", "errors.payroll.periodClosed");
}

// --- Listing and creating -------------------------------------------------------------------------

export type RunListItem = {
  id: string;
  companyId: string;
  period: string;
  type: "regular" | "off_cycle" | "reversal";
  status: string;
  employeeCount: number;
  totalNet: string;
  createdAt: Date;
};

export async function listRuns(
  db: DbClient,
  ctx: TenantContext,
  query: { companyId: string; page: number },
): Promise<{ rows: RunListItem[]; total: number }> {
  requirePermission(ctx, "payroll.view", companyTarget(query.companyId));
  return inTenant(db, ctx, async (tx) => {
    const where = { tenantId: ctx.tenantId, companyId: query.companyId };
    const [rows, total] = await Promise.all([
      tx.payrollRun.findMany({
        where,
        include: { period: true },
        orderBy: [{ period: { year: "desc" } }, { period: { month: "desc" } }, { createdAt: "desc" }],
        skip: (query.page - 1) * 24,
        take: 24,
      }),
      tx.payrollRun.count({ where }),
    ]);
    return {
      total,
      rows: rows.map((r) => ({
        id: r.id,
        companyId: r.companyId,
        period: runPeriod(r),
        type: r.type,
        status: r.status,
        employeeCount: r.employeeCount,
        totalNet: r.totalNet.toFixed(2),
        createdAt: r.createdAt,
      })),
    };
  });
}

export async function createRun(
  db: DbClient,
  ctx: TenantContext,
  input: { companyId: string; period: string; type: "regular" | "off_cycle"; note?: string | null },
): Promise<{ id: string }> {
  requirePermission(ctx, "payroll.run.process", companyTarget(input.companyId));
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    if (!company.active) throw new DomainError("BUSINESS_RULE", "errors.payroll.companyInactive");
    const period = await periodRecord(tx, ctx, input.companyId, input.period);
    // A regular run after a reversed one replaces it (AC3).
    const replaced =
      input.type === "regular"
        ? await tx.payrollRun.findFirst({
            where: { tenantId: ctx.tenantId, periodId: period.id, type: "regular", status: "reversed" },
            orderBy: { createdAt: "desc" },
            select: { id: true },
          })
        : null;
    try {
      const run = await tx.payrollRun.create({
        data: {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          periodId: period.id,
          type: input.type,
          replacesRunId: replaced?.id ?? null,
          note: input.note ?? null,
          createdBy: ctx.userId,
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "payroll_run.create",
        entityType: "payroll_run",
        entityId: run.id,
        changes: {
          companyId: input.companyId,
          period: input.period,
          type: input.type,
          replacesRunId: replaced?.id ?? null,
        },
      });
      return run;
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.payroll.runExists");
      throw error;
    }
  });
}

// --- Checklist (MODULES J "pre-run checklist") -------------------------------------------------------

export type RunChecklist = {
  employees: number;
  missingSalary: { id: string; number: string; nameAr: string; nameEn: string }[];
  noBank: number;
  openDays: number;
  pendingCorrections: number;
  pendingOvertime: number;
  pendingLeave: number;
  pendingAdjustments: number;
};

async function checklistOf(tx: Tx, run: RunRecord): Promise<RunChecklist | null> {
  if (run.type !== "regular") return null;
  const header = await loadRunHeader(tx, run.tenantId, run.id);
  if (!header) return null;
  const ids = await regularRunEmployees(tx, header);
  const tenantId = run.tenantId;
  const inPeriod = { gte: run.period.startDate, lte: run.period.endDate };
  const employeeId = { in: ids };
  const [withSalary, withBank, openDays, corrections, overtime, leave, adjustments] = await Promise.all([
    tx.employeeSalary.findMany({
      where: {
        tenantId,
        employeeId,
        effectiveFrom: { lte: run.period.endDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: run.period.startDate } }],
      },
      select: { employeeId: true },
      distinct: ["employeeId"],
    }),
    tx.employeeBankAccount.findMany({
      where: {
        tenantId,
        employeeId,
        effectiveFrom: { lte: run.period.endDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: run.period.endDate } }],
      },
      select: { employeeId: true },
      distinct: ["employeeId"],
    }),
    tx.attendanceDay.count({ where: { tenantId, employeeId, workDate: inPeriod, closed: false } }),
    tx.attendanceCorrection.count({ where: { tenantId, employeeId, workDate: inPeriod, status: "pending" } }),
    tx.overtimeRecord.count({ where: { tenantId, employeeId, workDate: inPeriod, status: "pending" } }),
    tx.leaveRequest.count({
      where: {
        tenantId,
        employeeId,
        status: "pending",
        startDate: { lte: run.period.endDate },
        endDate: { gte: run.period.startDate },
      },
    }),
    tx.payrollAdjustment.count({ where: { tenantId, targetPeriodId: run.periodId, status: "pending" } }),
  ]);
  const salaried = new Set(withSalary.map((s) => s.employeeId));
  const missing = ids.filter((id) => !salaried.has(id));
  const employees = missing.length
    ? await tx.employee.findMany({
        where: { tenantId, id: { in: missing.slice(0, 50) } },
        select: {
          id: true,
          employeeNumber: true,
          firstNameAr: true,
          familyNameAr: true,
          firstNameEn: true,
          familyNameEn: true,
        },
        orderBy: { employeeNumber: "asc" },
      })
    : [];
  return {
    employees: ids.length,
    missingSalary: employees.map((e) => ({
      id: e.id,
      number: e.employeeNumber,
      nameAr: `${e.firstNameAr} ${e.familyNameAr}`,
      nameEn: `${e.firstNameEn} ${e.familyNameEn}`,
    })),
    noBank: ids.length - new Set(withBank.map((b) => b.employeeId)).size,
    openDays,
    pendingCorrections: corrections,
    pendingOvertime: overtime,
    pendingLeave: leave,
    pendingAdjustments: adjustments,
  };
}

// --- Calculation ---------------------------------------------------------------------------------

/** Sets the run to `calculating`; the worker calculates it (progress shows on the run's page). */
export async function requestCalculation(db: DbClient, ctx: TenantContext, runId: string): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const run = await loadRun(tx, ctx, runId, "payroll.run.process", true);
    if (!["draft", "calculated", "stale"].includes(run.status))
      throw new DomainError("BUSINESS_RULE", "errors.payroll.notCalculable");
    if (run.type === "off_cycle") {
      const inputs = await tx.payrollInput.count({ where: { tenantId: ctx.tenantId, runId: run.id } });
      if (inputs === 0) throw new DomainError("BUSINESS_RULE", "errors.payroll.noInputs");
    }
    if (run.type === "reversal") {
      const original = await tx.payrollRun.findFirst({ where: { tenantId: ctx.tenantId, id: run.reversesRunId! } });
      if (!original || !["locked", "paid"].includes(original.status))
        throw new DomainError("BUSINESS_RULE", "errors.payroll.notReversible");
    }
    await tx.payrollRun.update({
      where: { id: run.id },
      data: { status: "calculating", error: null, progressDone: 0, progressTotal: 0, version: { increment: 1 } },
    });
    await enqueue(tx, ctx.tenantId, { type: "payroll.calculate", payload: { tenantId: ctx.tenantId, runId: run.id } });
    await audit(tx, ctx, {
      action: "payroll_run.calculate",
      entityType: "payroll_run",
      entityId: run.id,
      changes: { status: [run.status, "calculating"] },
    });
  });
}

// --- Detail ----------------------------------------------------------------------------------------

export type RegisterRow = {
  employeeId: string;
  number: string;
  nameAr: string;
  nameEn: string;
  gross: string;
  deductions: string;
  net: string;
  employerCost: string;
  flags: { capExceeded?: boolean; negativeNet?: boolean; noSalary?: boolean; noBank?: boolean };
  overrideReason: string | null;
  previousNet: string | null;
};

export type ComponentTotal = { code: string; lineType: string; labelAr: string; labelEn: string; amount: string };

export type RunDetail = {
  id: string;
  companyId: string;
  companyNameAr: string;
  companyNameEn: string;
  period: string;
  type: "regular" | "off_cycle" | "reversal";
  status: string;
  stale: boolean;
  calcVersion: number;
  progressDone: number;
  progressTotal: number;
  error: string | null;
  note: string | null;
  employeeCount: number;
  totals: { gross: string; deductions: string; net: string; employerCost: string };
  reversesRunId: string | null;
  replacesRunId: string | null;
  reversedById: string | null;
  workflowInstanceId: string | null;
  calculatedAt: Date | null;
  submittedAt: Date | null;
  approvedAt: Date | null;
  lockedAt: Date | null;
  paidAt: Date | null;
  version: number;
  checklist: RunChecklist | null;
  register: RegisterRow[];
  registerTotal: number;
  flagged: number;
  componentTotals: ComponentTotal[];
  previous: { runId: string; period: string; employeeCount: number; totals: RunDetail["totals"] } | null;
  can: { process: boolean; lock: boolean; exportPayment: boolean; submitter: boolean };
};

const money = (d: Prisma.Decimal | null | undefined) => (d ?? new Prisma.Decimal(0)).toFixed(2);

const isFlagged = (flags: RegisterRow["flags"], overrideReason: string | null) =>
  (flags.negativeNet === true || flags.capExceeded === true) && !overrideReason;

export async function getRun(db: DbClient, ctx: TenantContext, runId: string, page = 1): Promise<RunDetail> {
  return inTenant(db, ctx, async (tx) => {
    const run = await loadRun(tx, ctx, runId, "payroll.view");
    const company = await findCompany(tx, ctx.tenantId, run.companyId);
    const current = { tenantId: ctx.tenantId, runId: run.id, calcVersion: run.calcVersion };
    const previousPeriod =
      run.period.month === 1
        ? { year: run.period.year - 1, month: 12 }
        : { year: run.period.year, month: run.period.month - 1 };
    const [rows, registerTotal, allFlags, lineTotals, reversedBy, previous, checklist, stale] = await Promise.all([
      tx.payrollRunEmployee.findMany({
        where: current,
        orderBy: { employeeNumber: "asc" },
        skip: (page - 1) * REGISTER_PAGE,
        take: REGISTER_PAGE,
      }),
      tx.payrollRunEmployee.count({ where: current }),
      tx.payrollRunEmployee.findMany({ where: current, select: { flags: true, overrideReason: true } }),
      tx.payslipLine.groupBy({
        by: ["code", "lineType", "labelAr", "labelEn"],
        where: { tenantId: ctx.tenantId, runEmployee: current },
        _sum: { amount: true },
        _min: { position: true },
      }),
      tx.payrollRun.findFirst({
        where: { tenantId: ctx.tenantId, reversesRunId: run.id },
        select: { id: true },
        orderBy: { createdAt: "desc" },
      }),
      run.type === "regular"
        ? tx.payrollRun.findFirst({
            where: {
              tenantId: ctx.tenantId,
              companyId: run.companyId,
              type: "regular",
              status: { in: ["locked", "paid"] },
              period: previousPeriod,
            },
            include: { period: true },
          })
        : null,
      ["draft", "calculated", "stale"].includes(run.status) ? checklistOf(tx, run) : null,
      ["calculated", "in_review", "approved"].includes(run.status) ? isStale(tx, run) : false,
    ]);
    const previousNets = previous
      ? new Map(
          (
            await tx.payrollRunEmployee.findMany({
              where: {
                tenantId: ctx.tenantId,
                runId: previous.id,
                calcVersion: previous.calcVersion,
                employeeId: { in: rows.map((r) => r.employeeId) },
              },
              select: { employeeId: true, net: true },
            })
          ).map((r) => [r.employeeId, r.net.toFixed(2)]),
        )
      : null;
    const instance = run.workflowInstanceId
      ? await tx.workflowInstance.findFirst({
          where: { tenantId: ctx.tenantId, id: run.workflowInstanceId },
          select: { requesterMembershipId: true },
        })
      : null;
    return {
      id: run.id,
      companyId: run.companyId,
      companyNameAr: company.nameAr,
      companyNameEn: company.nameEn,
      period: runPeriod(run),
      type: run.type,
      status: run.status,
      stale,
      calcVersion: run.calcVersion,
      progressDone: run.progressDone,
      progressTotal: run.progressTotal,
      error: run.error,
      note: run.note,
      employeeCount: run.employeeCount,
      totals: {
        gross: money(run.totalGross),
        deductions: money(run.totalDeductions),
        net: money(run.totalNet),
        employerCost: money(run.totalEmployerCost),
      },
      reversesRunId: run.reversesRunId,
      replacesRunId: run.replacesRunId,
      reversedById: reversedBy?.id ?? null,
      workflowInstanceId: run.workflowInstanceId,
      calculatedAt: run.calculatedAt,
      submittedAt: run.submittedAt,
      approvedAt: run.approvedAt,
      lockedAt: run.lockedAt,
      paidAt: run.paidAt,
      version: run.version,
      checklist,
      register: rows.map((r) => ({
        employeeId: r.employeeId,
        number: r.employeeNumber,
        nameAr: r.nameAr,
        nameEn: r.nameEn,
        gross: money(r.gross),
        deductions: money(r.totalDeductions),
        net: money(r.net),
        employerCost: money(r.employerCost),
        flags: r.flags as RegisterRow["flags"],
        overrideReason: r.overrideReason,
        previousNet: previousNets ? (previousNets.get(r.employeeId) ?? null) : null,
      })),
      registerTotal,
      flagged: allFlags.filter((f) => isFlagged(f.flags as RegisterRow["flags"], f.overrideReason)).length,
      componentTotals: lineTotals
        .sort((a, b) => (a._min.position ?? 0) - (b._min.position ?? 0) || a.code.localeCompare(b.code))
        .map((l) => ({
          code: l.code,
          lineType: l.lineType,
          labelAr: l.labelAr,
          labelEn: l.labelEn,
          amount: money(l._sum.amount),
        })),
      previous: previous
        ? {
            runId: previous.id,
            period: runPeriod(previous),
            employeeCount: previous.employeeCount,
            totals: {
              gross: money(previous.totalGross),
              deductions: money(previous.totalDeductions),
              net: money(previous.totalNet),
              employerCost: money(previous.totalEmployerCost),
            },
          }
        : null,
      can: {
        process: allows(ctx, "payroll.run.process"),
        lock: allows(ctx, "payroll.run.lock"),
        exportPayment: allows(ctx, "payroll.export.payment") && allows(ctx, "employee.bank.view"),
        submitter: instance?.requesterMembershipId === ctx.membershipId,
      },
    };
  });
}

export type RunEmployeeDetail = {
  runId: string;
  period: string;
  status: string;
  employeeId: string;
  number: string;
  nameAr: string;
  nameEn: string;
  gross: string;
  deductions: string;
  net: string;
  employerCost: string;
  flags: RegisterRow["flags"];
  overrideReason: string | null;
  snapshot: Record<string, unknown>;
  lines: {
    code: string;
    lineType: "earning" | "deduction" | "employer_cost";
    labelAr: string;
    labelEn: string;
    quantity: string | null;
    rate: string | null;
    amount: string;
    trace: Record<string, unknown>;
  }[];
};

export async function runEmployeeLines(tx: Tx, tenantId: string, runEmployeeId: string) {
  const lines = await tx.payslipLine.findMany({ where: { tenantId, runEmployeeId }, orderBy: { position: "asc" } });
  return lines.map((l) => ({
    code: l.code,
    lineType: l.lineType,
    labelAr: l.labelAr,
    labelEn: l.labelEn,
    quantity: l.quantity ? l.quantity.toFixed(2) : null,
    rate: l.rate ? l.rate.toFixed(4) : null,
    amount: money(l.amount),
    trace: l.trace as Record<string, unknown>,
  }));
}

/** One employee's lines in a run, with the trace of each (the review drill-down, AC1). */
export async function getRunEmployee(
  db: DbClient,
  ctx: TenantContext,
  runId: string,
  employeeId: string,
): Promise<RunEmployeeDetail> {
  return inTenant(db, ctx, async (tx) => {
    const run = await loadRun(tx, ctx, runId, "payroll.view");
    const re = await tx.payrollRunEmployee.findFirst({
      where: { tenantId: ctx.tenantId, runId: run.id, employeeId, calcVersion: run.calcVersion },
    });
    if (!re) throw new DomainError("NOT_FOUND");
    return {
      runId: run.id,
      period: runPeriod(run),
      status: run.status,
      employeeId: re.employeeId,
      number: re.employeeNumber,
      nameAr: re.nameAr,
      nameEn: re.nameEn,
      gross: money(re.gross),
      deductions: money(re.totalDeductions),
      net: money(re.net),
      employerCost: money(re.employerCost),
      flags: re.flags as RegisterRow["flags"],
      overrideReason: re.overrideReason,
      snapshot: re.inputsSnapshot as Record<string, unknown>,
      lines: await runEmployeeLines(tx, ctx.tenantId, re.id),
    };
  });
}

/** A flagged result (negative net, over the deduction cap) is accepted with a reason. */
export async function overrideRunEmployee(
  db: DbClient,
  ctx: TenantContext,
  input: { runId: string; employeeId: string; reason: string },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const run = await loadRun(tx, ctx, input.runId, "payroll.run.process", true);
    if (run.status !== "calculated") throw new DomainError("BUSINESS_RULE", "errors.payroll.notCalculated");
    const re = await tx.payrollRunEmployee.findFirst({
      where: { tenantId: ctx.tenantId, runId: run.id, employeeId: input.employeeId, calcVersion: run.calcVersion },
    });
    if (!re) throw new DomainError("NOT_FOUND");
    await tx.payrollRunEmployee.update({ where: { id: re.id }, data: { overrideReason: input.reason } });
    await audit(tx, ctx, {
      action: "payroll_run.override",
      entityType: "payroll_run",
      entityId: run.id,
      changes: { employeeId: input.employeeId, overrideReason: [re.overrideReason, input.reason] },
    });
  });
}

// --- Approval (D57) --------------------------------------------------------------------------------

/** The Finance Approver; nobody found falls back to account owners (never the submitter). */
export async function financeSteps(tx: Tx, tenantId: string): Promise<Step[]> {
  const finance = await tx.role.findFirst({
    where: { tenantId, templateCode: "finance_approver", active: true },
    select: { id: true },
  });
  if (finance) return [{ resolver: { kind: "role", roleId: finance.id }, mode: "single" }];
  const hr = await tx.role.findFirst({
    where: { tenantId, templateCode: "hr_admin", active: true },
    select: { id: true },
  });
  if (hr) return [{ resolver: { kind: "role", roleId: hr.id }, mode: "single" }];
  throw new DomainError("BUSINESS_RULE", "errors.payroll.noApprover");
}

export async function submitRun(
  db: DbClient,
  ctx: TenantContext,
  runId: string,
): Promise<{ status: "pending" | "approved" }> {
  const outcome = await inTenant(db, ctx, async (tx) => {
    const run = await loadRun(tx, ctx, runId, "payroll.run.process", true);
    if (run.status !== "calculated") throw new DomainError("BUSINESS_RULE", "errors.payroll.notCalculated");
    if (await isStale(tx, run)) {
      await markRunsStale(tx, ctx, run.companyId, [run.periodId]);
      return { stale: true } as const;
    }
    const results = await tx.payrollRunEmployee.findMany({
      where: { tenantId: ctx.tenantId, runId: run.id, calcVersion: run.calcVersion },
      select: { flags: true, overrideReason: true },
    });
    if (results.length === 0) throw new DomainError("BUSINESS_RULE", "errors.payroll.emptyRun");
    const open = results.filter((r) => isFlagged(r.flags as RegisterRow["flags"], r.overrideReason)).length;
    if (open > 0) throw new DomainError("BUSINESS_RULE", "errors.payroll.flagsOpen", { count: open });
    await ensureDefaultDefinition(tx, ctx, {
      subjectType: PAYROLL_RUN_SUBJECT,
      nameAr: "اعتماد مسير الرواتب",
      nameEn: "Payroll run approval",
      steps: await financeSteps(tx, ctx.tenantId),
    });
    const started = await startWorkflow(tx, ctx, {
      subjectType: PAYROLL_RUN_SUBJECT,
      subjectId: run.id,
      attrs: {
        companyId: run.companyId,
        type: run.type,
        employees: run.employeeCount,
        totalNet: run.totalNet.toNumber(),
      },
      companyId: run.companyId,
    });
    await tx.payrollRun.update({
      where: { id: run.id },
      data: {
        status: "in_review",
        submittedAt: ctx.now(),
        workflowInstanceId: started.instanceId,
        version: { increment: 1 },
      },
    });
    await audit(tx, ctx, {
      action: "payroll_run.submit",
      entityType: "payroll_run",
      entityId: run.id,
      changes: { status: ["calculated", "in_review"], instanceId: started.instanceId },
    });
    if (started.status === "approved") await approveRun(tx, ctx, run.id);
    return { stale: false, status: started.status } as const;
  });
  if (outcome.stale) throw new DomainError("BUSINESS_RULE", "errors.payroll.runStale");
  return { status: outcome.status };
}

/** The submitter takes a run back from review (to recalculate it). */
export async function withdrawRun(db: DbClient, ctx: TenantContext, runId: string): Promise<void> {
  const run = await inTenant(db, ctx, (tx) => loadRun(tx, ctx, runId, "payroll.run.process"));
  if (run.status !== "in_review" || !run.workflowInstanceId)
    throw new DomainError("BUSINESS_RULE", "errors.payroll.notInReview");
  await cancelInstance(db, ctx, { instanceId: run.workflowInstanceId });
}

async function approveRun(tx: Tx, ctx: TenantContext, runId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM payroll_run WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${runId}::uuid FOR UPDATE`;
  const run = await tx.payrollRun.findFirst({
    where: { tenantId: ctx.tenantId, id: runId },
    include: { period: true },
  });
  if (!run || run.status !== "in_review") throw new DomainError("CONFLICT");
  // What was reviewed must still be what would be paid.
  if (await isStale(tx, run)) throw new DomainError("BUSINESS_RULE", "errors.payroll.runStale");
  await tx.payrollRun.update({
    where: { id: run.id },
    data: { status: "approved", approvedAt: ctx.now(), version: { increment: 1 } },
  });
  await audit(tx, ctx, {
    action: "payroll_run.approve",
    entityType: "payroll_run",
    entityId: run.id,
    changes: { status: ["in_review", "approved"] },
  });
}

registerSubject(PAYROLL_RUN_SUBJECT, {
  linkPath: (id) => `/payroll/runs/${id}`,
  describe: async (tx, ctx, runId): Promise<SubjectDetail[]> => {
    const run = await tx.payrollRun.findFirst({
      where: { tenantId: ctx.tenantId, id: runId },
      include: { period: true, company: { select: { nameAr: true, nameEn: true } } },
    });
    if (!run) return [];
    return [
      { label: "payroll.fields.company", value: `${run.company.nameAr} · ${run.company.nameEn}`, kind: "text" },
      { label: "payroll.fields.period", value: runPeriod(run), kind: "text" },
      { label: "payroll.fields.runType", value: `payroll.runTypes.${run.type}`, kind: "key" },
      { label: "payroll.fields.employees", value: String(run.employeeCount), kind: "text" },
      { label: "payroll.fields.totalNet", value: money(run.totalNet), kind: "text" },
    ];
  },
  onFinished: async (tx, ctx, finished) => {
    if (finished.status === "approved") return approveRun(tx, ctx, finished.subjectId);
    // Rejected, withdrawn or sent back: the officer reviews, recalculates and submits again.
    await tx.payrollRun.updateMany({
      where: { tenantId: ctx.tenantId, id: finished.subjectId, status: "in_review" },
      data: { status: "calculated", workflowInstanceId: null, version: { increment: 1 } },
    });
  },
});

// --- Lock, paid, reversal (AC2, AC3) ---------------------------------------------------------------

type Snapshot = { installments?: string[]; adjustments?: string[] };

async function publishPayslips(tx: Tx, ctx: TenantContext, run: RunRecord): Promise<void> {
  const published = await tx.payslip.findMany({
    where: { tenantId: ctx.tenantId, runId: run.id, publishedAt: null },
    select: { id: true, employeeId: true },
  });
  if (published.length === 0) return;
  await tx.payslip.updateMany({
    where: { tenantId: ctx.tenantId, id: { in: published.map((p) => p.id) }, publishedAt: null },
    data: { publishedAt: ctx.now() },
  });
  const members = await tx.tenantMembership.findMany({
    where: { tenantId: ctx.tenantId, employeeId: { in: published.map((p) => p.employeeId) }, status: "active" },
    select: { id: true, employeeId: true },
  });
  const slipOf = new Map(published.map((p) => [p.employeeId, p.id]));
  for (const m of members)
    await notify(tx, ctx.tenantId, {
      recipientMembershipId: m.id,
      category: "payroll",
      eventCode: "payslip_published",
      params: { period: runPeriod(run) },
      entityType: "payslip",
      entityId: slipOf.get(m.employeeId!)!,
      linkPath: "/me/payslips",
    });
}

/**
 * Locks an approved run (D57): from here its results never change. The period's attendance is
 * frozen, installments are deducted, adjustments applied and payslips created (published now or
 * when paid, by the company's setting). A reversal run's lock reverses the original instead.
 */
export async function lockRun(db: DbClient, ctx: TenantContext, runId: string): Promise<void> {
  const outcome = await inTenant(db, ctx, async (tx) => {
    const run = await loadRun(tx, ctx, runId, "payroll.run.lock", true);
    if (run.status !== "approved") throw new DomainError("BUSINESS_RULE", "errors.payroll.notApproved");
    if (await isStale(tx, run)) {
      await tx.payrollRun.update({ where: { id: run.id }, data: { status: "stale", version: { increment: 1 } } });
      return "stale" as const;
    }
    const rows = await tx.payrollRunEmployee.findMany({
      where: { tenantId: ctx.tenantId, runId: run.id, calcVersion: run.calcVersion },
      select: { id: true, employeeId: true, inputsSnapshot: true },
    });
    const employeeIds = rows.map((r) => r.employeeId);
    const inPeriod = { gte: run.period.startDate, lte: run.period.endDate };

    if (run.type === "reversal") {
      await reverseOriginal(tx, ctx, run);
    } else {
      for (const r of rows) {
        const snap = r.inputsSnapshot as Snapshot;
        if (snap.installments?.length)
          await tx.loanInstallment.updateMany({
            where: { tenantId: ctx.tenantId, id: { in: snap.installments }, status: "due" },
            data: { status: "deducted", deductedRunEmployeeId: r.id },
          });
        if (snap.adjustments?.length)
          await tx.payrollAdjustment.updateMany({
            where: { tenantId: ctx.tenantId, id: { in: snap.adjustments }, status: "approved" },
            data: { status: "applied", appliedRunId: run.id, version: { increment: 1 } },
          });
      }
      await settleRepaidLoans(tx, ctx, employeeIds);
      if (run.type === "regular")
        await tx.attendanceDay.updateMany({
          where: { tenantId: ctx.tenantId, employeeId: { in: employeeIds }, workDate: inPeriod, payrollLocked: false },
          data: { payrollLocked: true },
        });
      await tx.payslip.createMany({
        data: rows.map((r) => ({
          tenantId: ctx.tenantId,
          runId: run.id,
          employeeId: r.employeeId,
          runEmployeeId: r.id,
        })),
      });
    }
    await tx.payrollRun.update({
      where: { id: run.id },
      data: { status: "locked", lockedAt: ctx.now(), lockedBy: ctx.userId, version: { increment: 1 } },
    });
    if (run.type !== "reversal") {
      const settings = await payrollSettingsOn(tx, ctx.tenantId, run.companyId, iso(run.period.endDate));
      if (settings.payslipPublish === "ON_LOCK") await publishPayslips(tx, ctx, run);
      await enqueue(tx, ctx.tenantId, { type: "payroll.payslips", payload: { tenantId: ctx.tenantId, runId: run.id } });
    }
    await audit(tx, ctx, {
      action: "payroll_run.lock",
      entityType: "payroll_run",
      entityId: run.id,
      changes: { status: ["approved", "locked"], employees: rows.length },
    });
    return "locked" as const;
  });
  if (outcome === "stale") throw new DomainError("BUSINESS_RULE", "errors.payroll.runStale");
}

/** Loans whose every installment is deducted or settled are settled. */
async function settleRepaidLoans(tx: Tx, ctx: TenantContext, employeeIds: string[]): Promise<void> {
  if (employeeIds.length === 0) return;
  const loans = await tx.loan.findMany({
    where: {
      tenantId: ctx.tenantId,
      employeeId: { in: employeeIds },
      status: "active",
      installments: { none: { status: "due", scheduleVersion: { active: true } } },
    },
    select: { id: true },
  });
  if (loans.length === 0) return;
  await tx.loan.updateMany({
    where: { tenantId: ctx.tenantId, id: { in: loans.map((l) => l.id) } },
    data: { status: "settled", settledAt: ctx.now(), version: { increment: 1 } },
  });
}

/** The reversal is locked: the original is reversed and what it consumed is released. */
async function reverseOriginal(tx: Tx, ctx: TenantContext, reversal: RunRecord): Promise<void> {
  await tx.$queryRaw`SELECT id FROM payroll_run WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${reversal.reversesRunId!}::uuid FOR UPDATE`;
  const original = await tx.payrollRun.findFirst({ where: { tenantId: ctx.tenantId, id: reversal.reversesRunId! } });
  if (!original || !["locked", "paid"].includes(original.status))
    throw new DomainError("BUSINESS_RULE", "errors.payroll.notReversible");
  await tx.payrollRun.update({ where: { id: original.id }, data: { status: "reversed", version: { increment: 1 } } });
  const rows = await tx.payrollRunEmployee.findMany({
    where: { tenantId: ctx.tenantId, runId: original.id, calcVersion: original.calcVersion },
    select: { id: true, employeeId: true },
  });
  const rowIds = rows.map((r) => r.id);
  const released = await tx.loanInstallment.findMany({
    where: { tenantId: ctx.tenantId, deductedRunEmployeeId: { in: rowIds }, status: "deducted" },
    select: { id: true, loanId: true, scheduleVersion: { select: { active: true } } },
  });
  await tx.loanInstallment.updateMany({
    where: { tenantId: ctx.tenantId, id: { in: released.map((r) => r.id) } },
    data: { status: "due", deductedRunEmployeeId: null },
  });
  // Deducted under a schedule since replaced (deferred): it joins the current schedule again,
  // in its own period, so the replacement run deducts it.
  for (const r of released.filter((x) => !x.scheduleVersion.active)) {
    const active = await tx.loanScheduleVersion.findFirst({
      where: { tenantId: ctx.tenantId, loanId: r.loanId, active: true },
      select: { id: true },
    });
    if (!active) continue;
    const last = await tx.loanInstallment.aggregate({
      where: { tenantId: ctx.tenantId, scheduleVersionId: active.id },
      _max: { seq: true },
    });
    await tx.loanInstallment.update({
      where: { id: r.id },
      data: { scheduleVersionId: active.id, seq: (last._max.seq ?? 0) + 1 },
    });
  }
  if (released.length)
    await tx.loan.updateMany({
      where: { tenantId: ctx.tenantId, id: { in: released.map((l) => l.loanId) }, status: "settled" },
      data: { status: "active", settledAt: null, version: { increment: 1 } },
    });
  await tx.payrollAdjustment.updateMany({
    where: { tenantId: ctx.tenantId, appliedRunId: original.id, status: "applied" },
    data: { status: "approved", appliedRunId: null, version: { increment: 1 } },
  });
  // The replacement run reads the period's attendance again (corrections may be made meanwhile).
  if (original.type === "regular")
    await tx.attendanceDay.updateMany({
      where: {
        tenantId: ctx.tenantId,
        employeeId: { in: rows.map((r) => r.employeeId) },
        workDate: { gte: reversal.period.startDate, lte: reversal.period.endDate },
        payrollLocked: true,
      },
      data: { payrollLocked: false },
    });
  await audit(tx, ctx, {
    action: "payroll_run.reversed",
    entityType: "payroll_run",
    entityId: original.id,
    changes: { status: [original.status, "reversed"], reversalRunId: reversal.id },
  });
}

export async function markRunPaid(db: DbClient, ctx: TenantContext, runId: string): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const run = await loadRun(tx, ctx, runId, "payroll.run.lock", true);
    if (run.status !== "locked" || run.type === "reversal")
      throw new DomainError("BUSINESS_RULE", "errors.payroll.notLocked");
    await tx.payrollRun.update({
      where: { id: run.id },
      data: { status: "paid", paidAt: ctx.now(), paidBy: ctx.userId, version: { increment: 1 } },
    });
    await publishPayslips(tx, ctx, run);
    await audit(tx, ctx, {
      action: "payroll_run.paid",
      entityType: "payroll_run",
      entityId: run.id,
      changes: { status: ["locked", "paid"] },
    });
  });
}

/** A reversal run for a locked or paid run (AC3); it is calculated, approved and locked like any run. */
export async function reverseRun(db: DbClient, ctx: TenantContext, input: { runId: string; reason: string }) {
  return inTenant(db, ctx, async (tx) => {
    const run = await loadRun(tx, ctx, input.runId, "payroll.run.process", true);
    if (!["locked", "paid"].includes(run.status) || run.type === "reversal")
      throw new DomainError("BUSINESS_RULE", "errors.payroll.notReversible");
    try {
      const reversal = await tx.payrollRun.create({
        data: {
          tenantId: ctx.tenantId,
          companyId: run.companyId,
          periodId: run.periodId,
          type: "reversal",
          reversesRunId: run.id,
          note: input.reason,
          createdBy: ctx.userId,
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "payroll_run.reverse",
        entityType: "payroll_run",
        entityId: run.id,
        changes: { reversalRunId: reversal.id, reason: input.reason },
      });
      return reversal;
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.payroll.reversalExists");
      throw error;
    }
  });
}

// --- Payment export (D60) --------------------------------------------------------------------------

const csvCell = (v: string) => {
  // Cells starting with a formula character are quoted with a leading apostrophe (CSV injection).
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/**
 * Net pay per employee with their bank account, for the bank transfer. Needs
 * `payroll.export.payment` and `employee.bank.view`; recorded in the audit log.
 */
export async function paymentExport(
  db: DbClient,
  ctx: TenantContext,
  runId: string,
): Promise<{ filename: string; body: string }> {
  return inTenant(db, ctx, async (tx) => {
    const run = await loadRun(tx, ctx, runId, "payroll.view");
    requirePermission(ctx, "payroll.export.payment", companyTarget(run.companyId));
    requirePermission(ctx, "employee.bank.view", companyTarget(run.companyId));
    if (!["locked", "paid"].includes(run.status) || run.type === "reversal")
      throw new DomainError("BUSINESS_RULE", "errors.payroll.notLocked");
    const rows = await tx.payrollRunEmployee.findMany({
      where: { tenantId: ctx.tenantId, runId: run.id, calcVersion: run.calcVersion },
      orderBy: { employeeNumber: "asc" },
    });
    const banks = await tx.employeeBankAccount.findMany({
      where: {
        tenantId: ctx.tenantId,
        employeeId: { in: rows.map((r) => r.employeeId) },
        effectiveFrom: { lte: run.period.endDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: run.period.endDate } }],
      },
      orderBy: { effectiveFrom: "asc" },
    });
    const bankOf = new Map(banks.map((b) => [b.employeeId, b]));
    const lines = [
      ["employee_number", "name_en", "name_ar", "bank_name", "iban", "account_holder", "net_pay", "currency"].join(","),
    ];
    let count = 0;
    for (const r of rows) {
      if (r.net.lte(0)) continue;
      const b = bankOf.get(r.employeeId);
      lines.push(
        [
          r.employeeNumber,
          r.nameEn,
          r.nameAr,
          b?.bankName ?? "",
          b?.iban ?? "",
          b?.accountHolder ?? "",
          r.net.toFixed(2),
          "SAR",
        ]
          .map(csvCell)
          .join(","),
      );
      count += 1;
    }
    await audit(tx, ctx, {
      action: "payroll_run.export_payment",
      entityType: "payroll_run",
      entityId: run.id,
      changes: { rows: count },
    });
    return {
      filename: `payroll-payment-${runPeriod(run)}-${run.id.slice(0, 8)}.csv`,
      body: `﻿${lines.join("\r\n")}\r\n`,
    };
  });
}

/** Companies whose runs the member may see (the payroll pages' company picker). */
export async function runCompanies(db: DbClient, ctx: TenantContext) {
  return inTenant(db, ctx, async (tx) => {
    const ids = await payrollCompanies(tx, ctx, ["payroll.view"]);
    return tx.company.findMany({
      where: { tenantId: ctx.tenantId, active: true, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, nameAr: true, nameEn: true },
      orderBy: { nameEn: "asc" },
    });
  });
}
