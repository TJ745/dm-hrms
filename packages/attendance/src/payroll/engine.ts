import { createHash } from "node:crypto";
import {
  type ComponentMeta,
  type PayInput,
  type PayResult,
  type SalarySegment,
  type SiRate,
  Decimal,
  addDays,
  calculatePay,
  clip,
  daysInMonth,
} from "@dmhr/business-logic";
import { Prisma, type Tx, uuidv7 } from "@dmhr/database";
import { type PayrollSettings, SETTINGS_DEFAULTS, parseSettings } from "@dmhr/validation";
import { planDaysFor } from "../plan";

/**
 * The payroll run engine (MODULES J; CALCULATIONS §7). Used by the worker's calculation job
 * and by the web app's lock and review. It loads what a run needs, runs the pure calculation
 * (@dmhr/business-logic) for each employee and stores the lines. Every query names the
 * tenant: the worker's platform role has no row-level security.
 *
 * A run's results are versioned: each calculation inserts rows under a new `calc_version`,
 * so the previous one stays for comparison (§7.2).
 */

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (s: string) => new Date(`${s}T00:00:00Z`);

export type RunHeader = {
  id: string;
  tenantId: string;
  companyId: string;
  periodId: string;
  type: "regular" | "off_cycle" | "reversal";
  reversesRunId: string | null;
  status: string;
  calcVersion: number;
  period: { year: number; month: number; start: string; end: string };
};

export async function loadRunHeader(tx: Tx, tenantId: string, runId: string): Promise<RunHeader | null> {
  const r = await tx.payrollRun.findFirst({
    where: { tenantId, id: runId },
    include: { period: { select: { year: true, month: true, startDate: true, endDate: true } } },
  });
  if (!r) return null;
  return {
    id: r.id,
    tenantId,
    companyId: r.companyId,
    periodId: r.periodId,
    type: r.type,
    reversesRunId: r.reversesRunId,
    status: r.status,
    calcVersion: r.calcVersion,
    period: { year: r.period.year, month: r.period.month, start: iso(r.period.startDate), end: iso(r.period.endDate) },
  };
}

/** The company's payroll settings in effect on a date (Phase 7 settings, area `payroll`). */
export async function payrollSettingsOn(
  tx: Tx,
  tenantId: string,
  companyId: string,
  date: string,
): Promise<PayrollSettings> {
  const row = await tx.companySettingVersion.findFirst({
    where: { tenantId, companyId, area: "payroll", effectiveFrom: { lte: day(date) } },
    orderBy: { effectiveFrom: "desc" },
    select: { settings: true },
  });
  return row ? parseSettings("payroll", row.settings) : SETTINGS_DEFAULTS.payroll;
}

// --- Who is in a run --------------------------------------------------------------------------

type Position = { from: string; to: string | null; companyId: string; branchId: string; departmentId: string };

/** Days of the period the employee worked for the company (null: none). */
function employedRange(
  period: { start: string; end: string },
  employment: { hireDate: string; lastDay: string | null } | null,
  positions: Position[],
  companyId: string,
): { from: string; to: string } | null {
  if (!employment) return null;
  const inPeriod = clip(employment.hireDate, employment.lastDay, period.start, period.end);
  if (!inPeriod) return null;
  let from: string | null = null;
  let to: string | null = null;
  positions.forEach((p, i) => {
    if (p.companyId !== companyId) return;
    const next = positions[i + 1];
    const end = p.to ? addDays(p.to, -1) : next ? addDays(next.from, -1) : null;
    const part = clip(p.from, end, inPeriod.from, inPeriod.to);
    if (!part) return;
    from = from === null || part.from < from ? part.from : from;
    to = to === null || part.to > to ? part.to : to;
  });
  return from && to ? { from, to } : null;
}

/**
 * Employees a regular run pays: anyone who worked for the company on a day of the period, except
 * those whose final settlement pays this month's salary instead (D61).
 */
export async function regularRunEmployees(tx: Tx, run: RunHeader): Promise<string[]> {
  const rows = await tx.employmentRecord.findMany({
    where: { tenantId: run.tenantId, companyId: run.companyId, effectiveFrom: { lte: day(run.period.end) } },
    select: { employeeId: true },
    distinct: ["employeeId"],
  });
  const ids = rows.map((r) => r.employeeId);
  if (ids.length === 0) return [];
  const [facts, settled] = await Promise.all([
    loadEmployment(tx, run.tenantId, ids, run.period),
    tx.finalSettlement.findMany({
      where: {
        tenantId: run.tenantId,
        employeeId: { in: ids },
        status: { not: "reversed" },
        salaryFrom: { lte: day(run.period.start) },
        salaryTo: { gte: day(run.period.start) },
      },
      select: { employeeId: true },
    }),
  ]);
  const paidBySettlement = new Set(settled.map((s) => s.employeeId));
  return ids
    .filter((id) => !paidBySettlement.has(id))
    .filter((id) => {
      const f = facts.get(id);
      return f ? employedRange(run.period, f.employment, f.positions, run.companyId) !== null : false;
    })
    .sort();
}

/** Employees of an off-cycle run: those with inputs on it. */
export async function offCycleEmployees(tx: Tx, run: RunHeader): Promise<string[]> {
  const rows = await tx.payrollInput.findMany({
    where: { tenantId: run.tenantId, runId: run.id },
    select: { employeeId: true },
    distinct: ["employeeId"],
  });
  return rows.map((r) => r.employeeId).sort();
}

type EmploymentFacts = {
  employment: { hireDate: string; lastDay: string | null } | null;
  positions: Position[];
};

async function loadEmployment(
  tx: Tx,
  tenantId: string,
  employeeIds: string[],
  period: { start: string; end: string },
): Promise<Map<string, EmploymentFacts>> {
  const [periods, records] = await Promise.all([
    tx.employmentPeriod.findMany({
      where: {
        tenantId,
        employeeId: { in: employeeIds },
        hireDate: { lte: day(period.end) },
        OR: [{ exitDate: null }, { exitDate: { gte: day(period.start) } }],
      },
      select: { employeeId: true, hireDate: true, exitDate: true, lastWorkingDay: true },
      orderBy: { hireDate: "asc" },
    }),
    tx.employmentRecord.findMany({
      where: { tenantId, employeeId: { in: employeeIds } },
      select: {
        employeeId: true,
        effectiveFrom: true,
        effectiveTo: true,
        companyId: true,
        branchId: true,
        departmentId: true,
      },
      orderBy: { effectiveFrom: "asc" },
    }),
  ]);
  const out = new Map<string, EmploymentFacts>();
  for (const id of employeeIds) out.set(id, { employment: null, positions: [] });
  // The latest employment period that overlaps the month (a rehire in the month starts over).
  for (const p of periods) {
    const last = p.lastWorkingDay ?? p.exitDate;
    out.get(p.employeeId)!.employment = { hireDate: iso(p.hireDate), lastDay: last ? iso(last) : null };
  }
  for (const r of records)
    out.get(r.employeeId)!.positions.push({
      from: iso(r.effectiveFrom),
      to: r.effectiveTo ? iso(r.effectiveTo) : null,
      companyId: r.companyId,
      branchId: r.branchId,
      departmentId: r.departmentId,
    });
  return out;
}

// --- What a run reads ---------------------------------------------------------------------------

export type RunContext = {
  run: RunHeader;
  settings: PayrollSettings;
  components: Map<string, ComponentMeta>;
  si: { scheme: { ceiling: string; floor: string; prorate: boolean }; rates: SiRate[] } | null;
};

export async function loadRunContext(tx: Tx, run: RunHeader): Promise<RunContext> {
  const { tenantId, companyId } = run;
  const [settings, components, scheme] = await Promise.all([
    payrollSettingsOn(tx, tenantId, companyId, run.period.end),
    tx.salaryComponent.findMany({ where: { tenantId, companyId } }),
    tx.siScheme.findFirst({
      where: { tenantId, companyId, active: true },
      include: {
        versions: {
          where: { effectiveFrom: { lte: day(run.period.end) } },
          orderBy: { effectiveFrom: "desc" },
          take: 1,
        },
        rates: true,
      },
    }),
  ]);
  const version = scheme?.versions[0];
  return {
    run,
    settings,
    components: new Map(
      components.map((c) => [
        c.id,
        {
          id: c.id,
          code: c.code,
          nameAr: c.nameAr,
          nameEn: c.nameEn,
          kind: c.kind,
          nature: c.nature,
          inBasic: c.inBasic,
          inFixedGross: c.inFixedGross,
          inContributory: c.inContributory,
          inLoanCap: c.inLoanCap,
          prorate: c.prorate,
          order: c.payslipOrder,
        },
      ]),
    ),
    si:
      scheme && version
        ? {
            scheme: { ceiling: version.ceiling.toString(), floor: version.floor.toString(), prorate: version.prorate },
            rates: scheme.rates.map((r) => ({
              branchCode: r.branchCode,
              nationalityGroup: r.nationalityGroup,
              cohortFrom: r.cohortFrom ? iso(r.cohortFrom) : null,
              cohortTo: r.cohortTo ? iso(r.cohortTo) : null,
              employeeRate: r.employeeRate.toString(),
              employerRate: r.employerRate.toString(),
              effectiveFrom: iso(r.effectiveFrom),
              effectiveTo: r.effectiveTo ? iso(r.effectiveTo) : null,
            })),
          }
        : null,
  };
}

export type EmployeeResult = {
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  branchId: string | null;
  departmentId: string | null;
  result: PayResult;
  installmentIds: string[];
  adjustmentIds: string[];
  noBank: boolean;
  snapshot: Record<string, unknown>;
};

/**
 * Calculates a batch of employees (pure calculation over loaded inputs; nothing is written). A
 * final settlement calculates the leaver's last months without loan installments: it recovers
 * the whole loan balance on its own line (CALCULATIONS §11.2).
 */
export async function calculateEmployees(
  tx: Tx,
  ctx: RunContext,
  employeeIds: string[],
  opts: { installments?: boolean } = {},
): Promise<EmployeeResult[]> {
  if (employeeIds.length === 0) return [];
  const { run, settings } = ctx;
  const { tenantId } = run;
  const period = run.period;
  const periodKey = `${period.year}-${String(period.month).padStart(2, "0")}`;
  const ids = { in: employeeIds };
  const inPeriod = { gte: day(period.start), lte: day(period.end) };
  const offCycle = run.type === "off_cycle";

  const [employees, facts, salaries, absences, overtime, leaveDays, inputs, adjustments, installments, banks, plans] =
    await Promise.all([
      tx.employee.findMany({
        where: { tenantId, id: ids },
        select: {
          id: true,
          employeeNumber: true,
          firstNameAr: true,
          familyNameAr: true,
          firstNameEn: true,
          familyNameEn: true,
          nationality: true,
          siRegisteredOn: true,
          siExempt: true,
        },
      }),
      loadEmployment(tx, tenantId, employeeIds, period),
      tx.employeeSalary.findMany({
        where: {
          tenantId,
          employeeId: ids,
          effectiveFrom: { lte: day(period.end) },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: day(period.start) } }],
        },
        include: { lines: true },
        orderBy: { effectiveFrom: "asc" },
      }),
      offCycle
        ? []
        : tx.attendanceDay.findMany({
            where: { tenantId, employeeId: ids, workDate: inPeriod, status: "absent", closed: true },
            select: { employeeId: true, workDate: true },
          }),
      offCycle
        ? []
        : tx.overtimeRecord.findMany({
            where: {
              tenantId,
              employeeId: ids,
              workDate: inPeriod,
              status: "approved",
              compensation: "pay",
              approvedMinutes: { gt: 0 },
            },
            select: { employeeId: true, workDate: true, approvedMinutes: true, kind: true },
          }),
      offCycle
        ? []
        : tx.leaveRequestDay.findMany({
            where: {
              tenantId,
              employeeId: ids,
              date: inPeriod,
              payPercent: { lt: 100 },
              request: { status: "approved" },
            },
            select: {
              employeeId: true,
              date: true,
              amount: true,
              payPercent: true,
              request: { select: { leaveType: { select: { id: true, nameAr: true, nameEn: true, unit: true } } } },
            },
          }),
      tx.payrollInput.findMany({
        where: { tenantId, employeeId: ids, periodId: run.periodId, runId: offCycle ? run.id : null },
        select: { employeeId: true, componentId: true, amount: true, note: true },
      }),
      run.type === "regular"
        ? tx.payrollAdjustment.findMany({
            where: { tenantId, employeeId: ids, targetPeriodId: run.periodId, status: "approved" },
            select: { id: true, employeeId: true, componentId: true, amount: true, reason: true },
          })
        : [],
      offCycle || opts.installments === false
        ? []
        : tx.loanInstallment.findMany({
            where: {
              tenantId,
              period: periodKey,
              status: "due",
              scheduleVersion: { active: true },
              loan: { employeeId: ids, status: "active" },
            },
            select: {
              id: true,
              amount: true,
              seq: true,
              loan: {
                select: {
                  employeeId: true,
                  installmentCount: true,
                  loanType: { select: { nameAr: true, nameEn: true } },
                },
              },
            },
            orderBy: { seq: "asc" },
          }),
      tx.employeeBankAccount.findMany({
        where: {
          tenantId,
          employeeId: ids,
          effectiveFrom: { lte: day(period.end) },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: day(period.end) } }],
        },
        select: { employeeId: true },
      }),
      !offCycle && settings.dailyRateDivisor === "WORKING_DAYS"
        ? planDaysFor(tx, tenantId, employeeIds, period.start, period.end)
        : Promise.resolve(new Map()),
    ]);

  const byEmployee = <T extends { employeeId: string }>(rows: readonly T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(r.employeeId, [...(m.get(r.employeeId) ?? []), r]);
    return m;
  };
  const salaryBy = byEmployee(salaries);
  const absenceBy = byEmployee(absences);
  const overtimeBy = byEmployee(overtime);
  const leaveBy = byEmployee(leaveDays);
  const inputBy = byEmployee(inputs);
  const adjustmentBy = byEmployee(adjustments);
  const installmentBy = byEmployee(installments.map((i) => ({ ...i, employeeId: i.loan.employeeId })));
  const withBank = new Set(banks.map((b) => b.employeeId));

  const out: EmployeeResult[] = [];
  for (const e of employees) {
    const f = facts.get(e.id)!;
    const employed = offCycle
      ? { from: period.start, to: period.end }
      : employedRange(period, f.employment, f.positions, run.companyId);
    // Segments: each salary record clipped to the employed days (§3.3).
    const segments: SalarySegment[] = [];
    if (employed)
      for (const s of salaryBy.get(e.id) ?? []) {
        const part = clip(
          iso(s.effectiveFrom),
          s.effectiveTo ? addDays(iso(s.effectiveTo), -1) : null,
          employed.from,
          employed.to,
        );
        if (part)
          segments.push({
            ...part,
            lines: s.lines.map((l) => ({ componentId: l.componentId, amount: new Decimal(l.amount.toString()) })),
          });
      }
    const position = [...f.positions].reverse().find((p) => p.from <= (employed?.to ?? period.end)) ?? null;
    const plan = plans.get(e.id) as { calendarWorkday: boolean }[] | undefined;
    const workingDays = plan ? plan.filter((d) => d.calendarWorkday).length : daysInMonth(period.start);
    const input: PayInput = {
      period,
      employed,
      segments,
      components: ctx.components,
      rules: {
        prorationMethod: settings.prorationMethod,
        dailyRateDivisor: settings.dailyRateDivisor,
        standardDailyHours: settings.standardDailyHours,
        deductionCapPercent: settings.deductionCapPercent,
        overtime: {
          mode: settings.overtimeMode,
          grossFactor: settings.overtimeGrossFactor,
          basicFactor: settings.overtimeBasicFactor,
          multiplier: settings.overtimeMultiplier,
          base: settings.overtimeBase,
          restDayMultiplier: settings.overtimeRestDayMultiplier,
        },
      },
      workingDays,
      overtime: (overtimeBy.get(e.id) ?? []).map((o) => ({
        date: iso(o.workDate),
        minutes: o.approvedMinutes,
        kind: o.kind,
      })),
      absences: (absenceBy.get(e.id) ?? []).map((a) => iso(a.workDate)),
      leaveDays: (leaveBy.get(e.id) ?? [])
        .filter((d) => d.request.leaveType.unit !== "hour")
        .map((d) => ({
          date: iso(d.date),
          fraction: new Decimal(d.amount.toString()),
          payPercent: d.payPercent === null ? 100 : Number(d.payPercent),
          key: d.request.leaveType.id,
          nameAr: d.request.leaveType.nameAr,
          nameEn: d.request.leaveType.nameEn,
        })),
      inputs: (inputBy.get(e.id) ?? []).map((i) => ({
        componentId: i.componentId,
        amount: new Decimal(i.amount.toString()),
        note: i.note,
      })),
      adjustments: (adjustmentBy.get(e.id) ?? []).map((a) => ({
        id: a.id,
        componentId: a.componentId,
        amount: new Decimal(a.amount.toString()),
        reason: a.reason,
      })),
      si:
        ctx.si && f.employment
          ? {
              scheme: ctx.si.scheme,
              rates: ctx.si.rates,
              member: {
                saudi: e.nationality === "SA",
                // Without a registration date, the employee was registered when hired (§8 cohort).
                registeredOn: e.siRegisteredOn ? iso(e.siRegisteredOn) : f.employment.hireDate,
                exempt: e.siExempt,
              },
            }
          : null,
      installments: (installmentBy.get(e.id) ?? []).map((i) => ({
        id: i.id,
        amount: new Decimal(i.amount.toString()),
        nameAr: `${i.loan.loanType.nameAr} (${i.seq}/${i.loan.installmentCount})`,
        nameEn: `${i.loan.loanType.nameEn} (${i.seq}/${i.loan.installmentCount})`,
      })),
      offCycle,
    };
    const result = calculatePay(input);
    out.push({
      employeeId: e.id,
      employeeNumber: e.employeeNumber,
      nameAr: `${e.firstNameAr} ${e.familyNameAr}`,
      nameEn: `${e.firstNameEn} ${e.familyNameEn}`,
      branchId: position?.branchId ?? null,
      departmentId: position?.departmentId ?? null,
      result,
      installmentIds: input.installments.map((i) => i.id),
      adjustmentIds: input.adjustments.map((a) => a.id),
      noBank: !withBank.has(e.id),
      snapshot: {
        employed,
        fraction: result.fraction.toString(),
        segments: segments.map((s) => ({ from: s.from, to: s.to })),
        absences: input.absences.length,
        overtimeMinutes: input.overtime.reduce((n, o) => n + o.minutes, 0),
        workingDays,
        installments: input.installments.map((i) => i.id),
        adjustments: input.adjustments.map((a) => a.id),
      },
    });
  }
  return out;
}

const m4 = (d: Decimal) => d.toDecimalPlaces(4).toFixed(4);

/**
 * Stores a batch's results under the run's calculation version: two inserts a batch (the
 * employees, then all their lines), not two per employee, so a run's time doesn't grow with
 * round trips to the database (Phase 17, NFR 12.4).
 */
export async function storeResults(
  tx: Tx,
  run: RunHeader,
  calcVersion: number,
  results: EmployeeResult[],
): Promise<void> {
  if (results.length === 0) return;
  const rows = results.map((r) => ({ r, id: uuidv7() }));
  await tx.payrollRunEmployee.createMany({
    data: rows.map(({ r, id }) => ({
      id,
      tenantId: run.tenantId,
      runId: run.id,
      employeeId: r.employeeId,
      calcVersion,
      branchId: r.branchId,
      departmentId: r.departmentId,
      employeeNumber: r.employeeNumber,
      nameAr: r.nameAr,
      nameEn: r.nameEn,
      gross: m4(r.result.gross),
      totalDeductions: m4(r.result.deductions),
      net: m4(r.result.net),
      employerCost: m4(r.result.employerCost),
      flags: { ...r.result.flags, noBank: r.noBank },
      inputsSnapshot: r.snapshot as Prisma.InputJsonValue,
    })),
  });
  const lines = rows.flatMap(({ r, id }) =>
    r.result.lines.map((l, i) => ({
      tenantId: run.tenantId,
      runEmployeeId: id,
      componentId: l.componentId,
      lineType: l.lineType,
      code: l.code,
      labelAr: l.labelAr,
      labelEn: l.labelEn,
      quantity: l.quantity ? l.quantity.toDecimalPlaces(4).toFixed(4) : null,
      rate: l.rate ? l.rate.toDecimalPlaces(6).toFixed(6) : null,
      amount: m4(l.amount),
      trace: l.trace as Prisma.InputJsonValue,
      position: i,
    })),
  );
  if (lines.length > 0) await tx.payslipLine.createMany({ data: lines });
}

/**
 * A reversal run (§7.2): the original run's lines negated, employee by employee, so the two
 * add up to nothing. The original's locked rows are only read.
 */
export async function storeReversal(tx: Tx, run: RunHeader, calcVersion: number): Promise<number> {
  const original = await tx.payrollRun.findFirstOrThrow({
    where: { tenantId: run.tenantId, id: run.reversesRunId! },
    select: { calcVersion: true },
  });
  const rows = await tx.payrollRunEmployee.findMany({
    where: { tenantId: run.tenantId, runId: run.reversesRunId!, calcVersion: original.calcVersion },
    include: { lines: { orderBy: { position: "asc" } } },
  });
  if (rows.length === 0) return 0;
  const reversed = rows.map((o) => ({ o, id: uuidv7() }));
  await tx.payrollRunEmployee.createMany({
    data: reversed.map(({ o, id }) => ({
      id,
      tenantId: run.tenantId,
      runId: run.id,
      employeeId: o.employeeId,
      calcVersion,
      branchId: o.branchId,
      departmentId: o.departmentId,
      employeeNumber: o.employeeNumber,
      nameAr: o.nameAr,
      nameEn: o.nameEn,
      gross: o.gross.neg(),
      totalDeductions: o.totalDeductions.neg(),
      net: o.net.neg(),
      employerCost: o.employerCost.neg(),
      flags: {},
      inputsSnapshot: { reverses: o.id },
    })),
  });
  const lines = reversed.flatMap(({ o, id }) =>
    o.lines.map((l) => ({
      tenantId: run.tenantId,
      runEmployeeId: id,
      componentId: l.componentId,
      lineType: l.lineType,
      code: `REV:${l.code}`,
      labelAr: l.labelAr,
      labelEn: l.labelEn,
      quantity: l.quantity,
      rate: l.rate,
      amount: l.amount.neg(),
      trace: { reverses: l.id },
      position: l.position,
    })),
  );
  if (lines.length > 0) await tx.payslipLine.createMany({ data: lines });
  return rows.length;
}

/** Totals of the run's current calculation. */
export async function runTotals(tx: Tx, tenantId: string, runId: string, calcVersion: number) {
  const agg = await tx.payrollRunEmployee.aggregate({
    where: { tenantId, runId, calcVersion },
    _sum: { gross: true, totalDeductions: true, net: true, employerCost: true },
    _count: { _all: true },
  });
  return {
    employeeCount: agg._count._all,
    totalGross: agg._sum.gross ?? new Prisma.Decimal(0),
    totalDeductions: agg._sum.totalDeductions ?? new Prisma.Decimal(0),
    totalNet: agg._sum.net ?? new Prisma.Decimal(0),
    totalEmployerCost: agg._sum.employerCost ?? new Prisma.Decimal(0),
  };
}

// --- Staleness (MODULES J business rules) ---------------------------------------------------------

/**
 * A digest of everything a run's calculation reads. When an input changes after calculation
 * (a salary, an input, attendance, approved overtime or leave, an installment, an adjustment,
 * an employment change or the company's payroll settings), the digest changes and the run is
 * stale: it must be calculated again before it can be submitted, approved or locked.
 */
export async function inputsFingerprint(tx: Tx, run: RunHeader): Promise<string> {
  const { tenantId, companyId } = run;
  if (run.type === "reversal") return `reversal:${run.reversesRunId}`;
  const employeeIds = run.type === "off_cycle" ? await offCycleEmployees(tx, run) : await regularRunEmployees(tx, run);
  const ids = { in: employeeIds };
  const inPeriod = { gte: day(run.period.start), lte: day(run.period.end) };
  const periodKey = `${run.period.year}-${String(run.period.month).padStart(2, "0")}`;
  const [
    salaries,
    inputs,
    days,
    overtime,
    leave,
    installments,
    adjustments,
    records,
    periods,
    settings,
    components,
    si,
    employees,
  ] = await Promise.all([
    tx.employeeSalary.findMany({
      where: { tenantId, employeeId: ids, effectiveFrom: { lte: day(run.period.end) } },
      select: { id: true, effectiveTo: true },
    }),
    tx.payrollInput.findMany({
      where: { tenantId, periodId: run.periodId, runId: run.type === "off_cycle" ? run.id : null },
      select: { id: true, amount: true },
    }),
    tx.attendanceDay.findMany({
      where: { tenantId, employeeId: ids, workDate: inPeriod, status: "absent", closed: true },
      select: { id: true },
    }),
    tx.overtimeRecord.findMany({
      where: { tenantId, employeeId: ids, workDate: inPeriod, status: "approved" },
      select: { id: true, approvedMinutes: true, compensation: true },
    }),
    tx.leaveRequestDay.findMany({
      where: { tenantId, employeeId: ids, date: inPeriod, request: { status: "approved" } },
      select: { id: true, payPercent: true },
    }),
    tx.loanInstallment.findMany({
      where: {
        tenantId,
        period: periodKey,
        scheduleVersion: { active: true },
        loan: { employeeId: ids, status: "active" },
      },
      select: { id: true, status: true },
    }),
    tx.payrollAdjustment.findMany({
      where: { tenantId, targetPeriodId: run.periodId, status: "approved" },
      select: { id: true },
    }),
    tx.employmentRecord.findMany({ where: { tenantId, employeeId: ids }, select: { id: true } }),
    tx.employmentPeriod.findMany({ where: { tenantId, employeeId: ids }, select: { id: true, version: true } }),
    tx.companySettingVersion.findMany({ where: { tenantId, companyId, area: "payroll" }, select: { id: true } }),
    tx.salaryComponent.findMany({ where: { tenantId, companyId }, select: { id: true, version: true } }),
    tx.siRate.findMany({ where: { tenantId, scheme: { companyId } }, select: { id: true, effectiveTo: true } }),
    tx.employee.findMany({ where: { tenantId, id: ids }, select: { id: true, version: true } }),
  ]);
  const parts = [
    employeeIds,
    salaries.map((s) => `${s.id}:${s.effectiveTo?.toISOString() ?? ""}`),
    inputs.map((i) => `${i.id}:${i.amount.toString()}`),
    days.map((d) => d.id),
    overtime.map((o) => `${o.id}:${o.approvedMinutes}:${o.compensation}`),
    leave.map((l) => `${l.id}:${l.payPercent}`),
    installments.map((i) => `${i.id}:${i.status}`),
    adjustments.map((a) => a.id),
    records.map((r) => r.id),
    periods.map((p) => `${p.id}:${p.version}`),
    settings.map((s) => s.id),
    components.map((c) => `${c.id}:${c.version}`),
    si.map((r) => `${r.id}:${r.effectiveTo?.toISOString() ?? ""}`),
    employees.map((e) => `${e.id}:${e.version}`),
  ].map((list) => [...list].sort().join(","));
  return createHash("sha256").update(parts.join("|")).digest("hex");
}

// --- The whole calculation (worker job) ---------------------------------------------------------

export const PAYROLL_BATCH = 100;

export type Transact = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/**
 * Calculates a run that was set to `calculating` (the worker's job; integration tests call it
 * directly). Batches are separate transactions, so progress shows while it runs; the run
 * becomes `calculated` with its totals and fingerprint only when every batch is stored.
 */
export async function calculateRun(
  transact: Transact,
  tenantId: string,
  runId: string,
): Promise<{ status: "calculated" | "skipped"; employees: number }> {
  const start = await transact(async (tx) => {
    const run = await loadRunHeader(tx, tenantId, runId);
    if (!run || run.status !== "calculating") return null;
    const employeeIds =
      run.type === "reversal"
        ? []
        : run.type === "off_cycle"
          ? await offCycleEmployees(tx, run)
          : await regularRunEmployees(tx, run);
    await tx.payrollRun.update({
      where: { id: run.id },
      data: { progressDone: 0, progressTotal: employeeIds.length, error: null },
    });
    // A failed calculation leaves its rows behind (they're never deleted): start past them.
    const stored = await tx.payrollRunEmployee.aggregate({
      where: { tenantId, runId: run.id },
      _max: { calcVersion: true },
    });
    return { run, employeeIds, calcVersion: Math.max(run.calcVersion, stored._max.calcVersion ?? 0) + 1 };
  });
  if (!start) return { status: "skipped", employees: 0 };
  const { run, employeeIds, calcVersion } = start;
  try {
    if (run.type === "reversal") {
      await transact((tx) => storeReversal(tx, run, calcVersion));
    } else {
      const ctx = await transact((tx) => loadRunContext(tx, run));
      for (let i = 0; i < employeeIds.length; i += PAYROLL_BATCH) {
        const batch = employeeIds.slice(i, i + PAYROLL_BATCH);
        await transact(async (tx) => {
          await storeResults(tx, run, calcVersion, await calculateEmployees(tx, ctx, batch));
          await tx.payrollRun.update({
            where: { id: run.id },
            data: { progressDone: Math.min(employeeIds.length, i + batch.length) },
          });
        });
      }
    }
    await transact(async (tx) => {
      const totals = await runTotals(tx, tenantId, run.id, calcVersion);
      const ctx = run.type === "reversal" ? null : await loadRunContext(tx, run);
      await tx.payrollRun.update({
        where: { id: run.id },
        data: {
          ...totals,
          status: "calculated",
          calcVersion,
          calculatedAt: new Date(),
          progressDone: employeeIds.length,
          fingerprint: await inputsFingerprint(tx, run),
          rulesSnapshot: ctx
            ? ({ settings: ctx.settings, si: ctx.si?.scheme ?? null } as unknown as Prisma.InputJsonValue)
            : Prisma.DbNull,
          version: { increment: 1 },
        },
      });
    });
    return { status: "calculated", employees: employeeIds.length };
  } catch (error) {
    await transact((tx) =>
      tx.payrollRun.update({
        where: { id: run.id },
        data: { status: run.calcVersion > 0 ? "stale" : "draft", error: "errors.payroll.calculationFailed" },
      }),
    );
    throw error;
  }
}
