import {
  type EosRules,
  type ExitTypeCode,
  type FactorStep,
  Decimal,
  addDays,
  eosAward,
  excludedServiceDays,
  leaveEncashment,
  noticeCompensation,
  round2,
  serviceDuration,
} from "@dmhr/business-logic";
import type { Tx } from "@dmhr/database";
import { loadLeaveEmployee, loadPolicies } from "../leave/employee";
import { projectYear, readBalances } from "../leave/ledger";
import { type RunHeader, calculateEmployees, loadRunContext } from "../payroll/engine";

/**
 * The final settlement calculation (MODULES L; CALCULATIONS §2, §11; D61–D64). It reads the
 * exit, the company's end-of-service rules, the salary on the last working day, leave, loans and
 * the months of salary no closed payroll run paid, and returns the lines with their inputs.
 * Nothing is written. Every query names the tenant.
 */

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const m2 = (d: Decimal) => round2(d).toFixed(2);
const NO_PERIOD = "00000000-0000-0000-0000-000000000000";

export type SettlementLineDraft = {
  kind: "unpaid_salary" | "eos" | "leave_encashment" | "notice_compensation" | "loan_recovery";
  amount: Decimal;
  inputs: Record<string, unknown>;
};

export type SettlementCalculation = {
  companyId: string;
  periodId: string;
  ruleSetVersionId: string;
  service: { years: number; months: number; days: number; serviceYears: Decimal; excludedDays: number };
  eosWage: Decimal;
  salaryFrom: string | null;
  salaryTo: string | null;
  exit: {
    hireDate: string;
    noticeGivenOn: string | null;
    lastWorkingDay: string;
    exitDate: string;
    exitType: ExitTypeCode;
    reason: string | null;
    art87: boolean;
    art87Reason: string | null;
    fixedGross: string;
    encashmentBase: string;
  };
  lines: SettlementLineDraft[];
  total: Decimal;
};

export type SettlementProblem = "notExiting" | "noCompany" | "noRules" | "noSalary";

export class SettlementError extends Error {
  constructor(readonly problem: SettlementProblem) {
    super(problem);
  }
}

export function rulesOf(v: {
  tiers: unknown;
  exitFactors: unknown;
  excludedUnpaidLeaveThresholdDays: number;
  noticeDaysEmployee: number;
  noticeDaysEmployer: number;
}): EosRules {
  return {
    tiers: v.tiers as EosRules["tiers"],
    exitFactors: v.exitFactors as Record<ExitTypeCode, FactorStep[]>,
    excludedUnpaidLeaveThresholdDays: v.excludedUnpaidLeaveThresholdDays,
    noticeDays: { employee: v.noticeDaysEmployee, employer: v.noticeDaysEmployer },
  };
}

/** The company's active rule set version in effect on a date. */
export async function rulesOn(tx: Tx, tenantId: string, companyId: string, date: string) {
  return tx.eosRuleSetVersion.findFirst({
    where: { tenantId, ruleSet: { companyId, active: true }, effectiveFrom: { lte: day(date) } },
    orderBy: { effectiveFrom: "desc" },
  });
}

/** The company an employee worked for on a date (their employment record then). */
async function companyOn(tx: Tx, tenantId: string, employeeId: string, date: string): Promise<string | null> {
  const r = await tx.employmentRecord.findFirst({
    where: { tenantId, employeeId, effectiveFrom: { lte: day(date) } },
    orderBy: { effectiveFrom: "desc" },
    select: { companyId: true },
  });
  return r?.companyId ?? null;
}

/** The wage bases of the salary in effect on a date (CALCULATIONS §1.2 flags). */
export async function wagesOn(tx: Tx, tenantId: string, employeeIds: string[], date: string) {
  const salaries = await tx.employeeSalary.findMany({
    where: {
      tenantId,
      employeeId: { in: employeeIds },
      effectiveFrom: { lte: day(date) },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: day(date) } }],
    },
    select: { employeeId: true, lines: { select: { componentId: true, amount: true } } },
  });
  const componentIds = [...new Set(salaries.flatMap((s) => s.lines.map((l) => l.componentId)))];
  const components = new Map(
    (
      await tx.salaryComponent.findMany({
        where: { tenantId, id: { in: componentIds } },
        select: { id: true, kind: true, inEos: true, inEncashment: true, inFixedGross: true },
      })
    ).map((c) => [c.id, c]),
  );
  const out = new Map<string, { eos: Decimal; encashment: Decimal; fixedGross: Decimal }>();
  for (const s of salaries) {
    const w = { eos: new Decimal(0), encashment: new Decimal(0), fixedGross: new Decimal(0) };
    for (const l of s.lines) {
      const c = components.get(l.componentId);
      if (!c || c.kind !== "earning") continue;
      const a = new Decimal(l.amount.toString());
      if (c.inEos) w.eos = w.eos.plus(a);
      if (c.inEncashment) w.encashment = w.encashment.plus(a);
      if (c.inFixedGross) w.fixedGross = w.fixedGross.plus(a);
    }
    out.set(s.employeeId, w);
  }
  return out;
}

/** Approved unpaid leave days of employees up to a date (the §2.4 exclusion). */
export async function unpaidLeaveDays(tx: Tx, tenantId: string, employeeIds: string[], from: string, to: string) {
  const rows = await tx.leaveRequestDay.findMany({
    where: {
      tenantId,
      employeeId: { in: employeeIds },
      date: { gte: day(from), lte: day(to) },
      request: { status: "approved", leaveType: { category: "unpaid" } },
    },
    select: { employeeId: true, date: true, amount: true },
  });
  const out = new Map<string, { date: string; amount: Decimal }[]>();
  for (const r of rows)
    out.set(r.employeeId, [
      ...(out.get(r.employeeId) ?? []),
      { date: iso(r.date), amount: new Decimal(r.amount.toString()) },
    ]);
  return out;
}

const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const nextMonth = (d: string) => {
  const [y, m] = d.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};
const monthEnd = (d: string) => addDays(nextMonth(d), -1);

/**
 * The months whose salary the settlement pays (D61): from the month after the employee's last
 * regular run that is approved, locked or paid, to the month of the last working day. With no
 * such run, the final month only. Never before the hire date's month.
 */
async function unpaidMonths(
  tx: Tx,
  tenantId: string,
  employeeId: string,
  hireDate: string,
  lastWorkingDay: string,
): Promise<string[]> {
  const rows = await tx.$queryRaw<{ last: Date | null }[]>`
    SELECT max(p.start_date) AS last
      FROM payroll_run_employee e
      JOIN payroll_run r ON r.tenant_id = e.tenant_id AND r.id = e.run_id AND r.calc_version = e.calc_version
      JOIN payroll_period p ON p.tenant_id = r.tenant_id AND p.id = r.period_id
     WHERE e.tenant_id = ${tenantId}::uuid AND e.employee_id = ${employeeId}::uuid
       AND r.type = 'regular' AND r.status IN ('approved', 'locked', 'paid')
       AND p.end_date >= ${hireDate}::date`;
  const lastPaid = rows[0]?.last ? iso(rows[0].last) : null;
  const finalMonth = monthStart(lastWorkingDay);
  let from = lastPaid ? nextMonth(lastPaid) : finalMonth;
  if (from < monthStart(hireDate)) from = monthStart(hireDate);
  const months: string[] = [];
  for (let m = from; m <= finalMonth; m = nextMonth(m)) months.push(m);
  return months;
}

export async function calculateSettlement(
  tx: Tx,
  tenantId: string,
  input: { employeeId: string; settlementId?: string; art87: boolean; art87Reason: string | null },
): Promise<SettlementCalculation> {
  const { employeeId } = input;
  const period = await tx.employmentPeriod.findFirst({
    where: { tenantId, employeeId },
    orderBy: { hireDate: "desc" },
  });
  if (!period?.exitDate || !period.exitType) throw new SettlementError("notExiting");
  const hireDate = iso(period.hireDate);
  const exitDate = iso(period.exitDate);
  const lastWorkingDay = period.lastWorkingDay ? iso(period.lastWorkingDay) : exitDate;
  const exitType = period.exitType as ExitTypeCode;
  const art87 = exitType === "resignation" && input.art87;

  const companyId = await companyOn(tx, tenantId, employeeId, lastWorkingDay);
  if (!companyId) throw new SettlementError("noCompany");
  const version = await rulesOn(tx, tenantId, companyId, lastWorkingDay);
  if (!version) throw new SettlementError("noRules");
  const rules = rulesOf(version);
  const wages = (await wagesOn(tx, tenantId, [employeeId], lastWorkingDay)).get(employeeId);
  if (!wages) throw new SettlementError("noSalary");

  // Service (§2) and the award (§11.1).
  const unpaid = (await unpaidLeaveDays(tx, tenantId, [employeeId], hireDate, lastWorkingDay)).get(employeeId) ?? [];
  const excludedDays = excludedServiceDays(hireDate, unpaid, rules.excludedUnpaidLeaveThresholdDays);
  const service = serviceDuration(hireDate, lastWorkingDay, excludedDays);
  const award = eosAward(rules, wages.eos, service.serviceYears, exitType, art87);
  const lines: SettlementLineDraft[] = [];

  // 1. Unpaid salary (D61): the payroll engine, month by month, without loan installments.
  const months = await unpaidMonths(tx, tenantId, employeeId, hireDate, lastWorkingDay);
  const periods = await tx.payrollPeriod.findMany({
    where: { tenantId, companyId, startDate: { in: months.map(day) } },
    select: { id: true, startDate: true },
  });
  const periodOf = new Map(periods.map((p) => [iso(p.startDate), p.id]));
  let salary = new Decimal(0);
  const salaryMonths: Record<string, unknown>[] = [];
  const adjustments: string[] = [];
  for (const start of months) {
    const [year, month] = start.split("-").map(Number) as [number, number];
    const header: RunHeader = {
      id: input.settlementId ?? NO_PERIOD,
      tenantId,
      companyId,
      periodId: periodOf.get(start) ?? NO_PERIOD,
      type: "regular",
      reversesRunId: null,
      status: "calculating",
      calcVersion: 0,
      period: { year, month, start, end: monthEnd(start) },
    };
    const ctx = await loadRunContext(tx, header);
    const [result] = await calculateEmployees(tx, ctx, [employeeId], { installments: false });
    if (!result) continue;
    const r = result.result;
    salary = salary.plus(r.net);
    adjustments.push(...result.adjustmentIds);
    salaryMonths.push({
      period: start.slice(0, 7),
      employed: result.snapshot.employed,
      gross: m2(r.gross),
      deductions: m2(r.deductions),
      net: m2(r.net),
      lines: r.lines
        .filter((l) => l.lineType !== "employer_cost")
        .map((l) => ({ type: l.lineType, labelAr: l.labelAr, labelEn: l.labelEn, amount: m2(l.amount) })),
    });
  }
  lines.push({
    kind: "unpaid_salary",
    amount: round2(salary),
    inputs: { months: salaryMonths, adjustments },
  });

  // 2. End-of-service award.
  lines.push({
    kind: "eos",
    amount: award.award,
    inputs: {
      wage: m2(wages.eos),
      serviceYears: service.serviceYears.toFixed(6),
      service: { years: service.years, months: service.months, days: service.days },
      excludedDays,
      tiers: award.tiers.map((t) => ({
        upToYears: t.upToYears,
        months: t.months,
        years: t.years.toFixed(6),
        amount: m2(t.amount),
      })),
      fullAward: m2(award.fullAward),
      exitType,
      art87,
      factor: award.factor.toFixed(6),
    },
  });

  // 3. Leave encashment (§6.4): unused annual leave on the last working day.
  const emp = await loadLeaveEmployee(tx, tenantId, employeeId);
  const types = await tx.leaveType.findMany({
    where: { tenantId, companyId, category: "annual", usesBalance: true },
    select: { id: true, nameAr: true, nameEn: true },
  });
  let unusedDays = new Decimal(0);
  const leave: Record<string, unknown>[] = [];
  if (emp?.service)
    for (const t of types) {
      const p = projectYear(
        emp,
        t.id,
        await loadPolicies(tx, tenantId, t.id),
        await readBalances(tx, tenantId, employeeId, t.id),
        lastWorkingDay,
      );
      if (!p) continue;
      const days = p.balance.plus(p.unposted).plus(p.carryIn);
      if (days.isZero()) continue;
      unusedDays = unusedDays.plus(days);
      leave.push({
        leaveTypeId: t.id,
        nameAr: t.nameAr,
        nameEn: t.nameEn,
        yearStart: p.yearStart,
        days: days.toFixed(4),
      });
    }
  lines.push({
    kind: "leave_encashment",
    amount: leaveEncashment(unusedDays, wages.encashment),
    inputs: { unusedDays: unusedDays.toFixed(4), base: m2(wages.encashment), divisor: 30, types: leave },
  });

  // 4. Notice-period compensation (D63).
  const noticeGivenOn = period.noticeGivenOn ? iso(period.noticeGivenOn) : null;
  const notice = noticeCompensation(rules, { exitType, noticeGivenOn, lastWorkingDay, monthlyWage: wages.fixedGross });
  lines.push({
    kind: "notice_compensation",
    amount: notice.amount,
    inputs: {
      by: notice.by,
      noticeGivenOn,
      requiredDays: notice.requiredDays,
      servedDays: notice.servedDays,
      unservedDays: notice.unservedDays,
      wage: m2(wages.fixedGross),
    },
  });

  // 5. Outstanding loans and advances (a deduction).
  const due = await tx.loanInstallment.findMany({
    where: { tenantId, status: "due", scheduleVersion: { active: true }, loan: { employeeId, status: "active" } },
    select: {
      id: true,
      amount: true,
      loanId: true,
      loan: { select: { loanType: { select: { nameAr: true, nameEn: true } } } },
    },
  });
  const byLoan = new Map<string, { nameAr: string; nameEn: string; balance: Decimal; installments: string[] }>();
  for (const i of due) {
    const l = byLoan.get(i.loanId) ?? {
      nameAr: i.loan.loanType.nameAr,
      nameEn: i.loan.loanType.nameEn,
      balance: new Decimal(0),
      installments: [],
    };
    l.balance = l.balance.plus(i.amount.toString());
    l.installments.push(i.id);
    byLoan.set(i.loanId, l);
  }
  const loanBalance = [...byLoan.values()].reduce((s, l) => s.plus(l.balance), new Decimal(0));
  lines.push({
    kind: "loan_recovery",
    amount: round2(loanBalance).negated(),
    inputs: {
      loans: [...byLoan.entries()].map(([loanId, l]) => ({
        loanId,
        nameAr: l.nameAr,
        nameEn: l.nameEn,
        balance: m2(l.balance),
        installments: l.installments,
      })),
    },
  });

  return {
    companyId,
    periodId: period.id,
    ruleSetVersionId: version.id,
    service: { ...service, excludedDays },
    eosWage: wages.eos,
    salaryFrom: months[0] ?? null,
    salaryTo: months.length ? lastWorkingDay : null,
    exit: {
      hireDate,
      noticeGivenOn,
      lastWorkingDay,
      exitDate,
      exitType,
      reason: period.exitReason,
      art87,
      art87Reason: art87 ? input.art87Reason : null,
      fixedGross: m2(wages.fixedGross),
      encashmentBase: m2(wages.encashment),
    },
    lines,
    total: lines.reduce((s, l) => s.plus(l.amount), new Decimal(0)),
  };
}

/**
 * The end-of-service provision (MODULES L): what employees would be owed if they left on `asOf`,
 * by their company's active rules: service with exclusions, the wage, the full award (as if the
 * employer ended the contract) and the award on resignation.
 */
export async function provisionFor(
  tx: Tx,
  tenantId: string,
  employees: { employeeId: string; companyId: string; hireDate: string }[],
  asOf: string,
) {
  const ids = employees.map((e) => e.employeeId);
  const earliest = employees.reduce((m, e) => (e.hireDate < m ? e.hireDate : m), asOf);
  const [wages, unpaid] = await Promise.all([
    wagesOn(tx, tenantId, ids, asOf),
    unpaidLeaveDays(tx, tenantId, ids, earliest, asOf),
  ]);
  const rulesBy = new Map<string, EosRules | null>();
  for (const companyId of new Set(employees.map((e) => e.companyId))) {
    const v = await rulesOn(tx, tenantId, companyId, asOf);
    rulesBy.set(companyId, v ? rulesOf(v) : null);
  }
  return employees.map((e) => {
    const rules = rulesBy.get(e.companyId);
    const wage = wages.get(e.employeeId)?.eos ?? null;
    if (!rules || wage === null) return { ...e, wage: null, service: null, award: null, resignation: null };
    const excludedDays = excludedServiceDays(
      e.hireDate,
      unpaid.get(e.employeeId) ?? [],
      rules.excludedUnpaidLeaveThresholdDays,
    );
    const service = serviceDuration(e.hireDate, asOf, excludedDays);
    return {
      ...e,
      wage,
      service: { ...service, excludedDays },
      award: eosAward(rules, wage, service.serviceYears, "termination").award,
      resignation: eosAward(rules, wage, service.serviceYears, "resignation").award,
    };
  });
}
