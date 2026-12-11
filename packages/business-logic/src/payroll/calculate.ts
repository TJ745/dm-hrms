import { Decimal, round2 } from "../money";
import {
  type DailyRateDivisor,
  type OvertimeRules,
  type ProrationMethod,
  dailyDivisor,
  daysInclusive,
  employedFraction,
  overtimeHourlyPay,
} from "./rates";
import { type SiMember, type SiRate, type SiSchemeVersion, contributions } from "./si";

/**
 * One employee's payslip for one period (CALCULATIONS §7.1). Pure: the engine loads the
 * inputs, this returns the lines. Each line is rounded to 2 decimals half-up; totals are sums
 * of the rounded lines (§1.1). Amounts are positive; the line type says which way they go.
 */

export type ComponentMeta = {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  kind: "earning" | "deduction";
  nature: "fixed" | "variable";
  inBasic: boolean;
  inFixedGross: boolean;
  inContributory: boolean;
  inLoanCap: boolean;
  prorate: boolean;
  order: number;
};

/** A salary in effect over part of the period (inclusive dates), with its monthly amounts. */
export type SalarySegment = { from: string; to: string; lines: { componentId: string; amount: Decimal }[] };

export type PayrollRules = {
  prorationMethod: ProrationMethod;
  dailyRateDivisor: DailyRateDivisor;
  standardDailyHours: Decimal | number;
  deductionCapPercent: number;
  overtime: OvertimeRules;
};

export type LineType = "earning" | "deduction" | "employer_cost";

export type PayLine = {
  lineType: LineType;
  code: string;
  componentId: string | null;
  labelAr: string;
  labelEn: string;
  quantity: Decimal | null;
  rate: Decimal | null;
  amount: Decimal;
  /** The formula's inputs, for the payslip's "how was this calculated". */
  trace: Record<string, unknown>;
  order: number;
};

export type PayInput = {
  period: { start: string; end: string };
  /** The employed part of the period (null: not employed in it). */
  employed: { from: string; to: string } | null;
  segments: SalarySegment[];
  components: ReadonlyMap<string, ComponentMeta>;
  rules: PayrollRules;
  /** Working days of the month on the work calendar (for the WORKING_DAYS divisor). */
  workingDays: number;
  overtime: { date: string; minutes: number; kind: "workday" | "rest_day" | "holiday" }[];
  absences: string[];
  /** Approved leave days paid at less than 100% (unpaid leave, sick-pay tiers). */
  leaveDays: {
    date: string;
    fraction: Decimal | number;
    payPercent: number;
    key: string;
    nameAr: string;
    nameEn: string;
  }[];
  /** Variable items for the period (bonuses, commissions, deductions). */
  inputs: { componentId: string; amount: Decimal; note?: string | null }[];
  /** Approved payroll adjustments applied in this run. */
  adjustments: { id: string; componentId: string; amount: Decimal; reason: string }[];
  si: { scheme: SiSchemeVersion; rates: SiRate[]; member: SiMember } | null;
  installments: { id: string; amount: Decimal; nameAr: string; nameEn: string }[];
  /** An off-cycle run pays only its own inputs (MODULES J "off-cycle runs"). */
  offCycle?: boolean;
};

export type PayResult = {
  lines: PayLine[];
  gross: Decimal;
  deductions: Decimal;
  net: Decimal;
  employerCost: Decimal;
  flags: { capExceeded: boolean; negativeNet: boolean; noSalary: boolean };
  /** The employed fraction (§3.2) and the deduction cap, for the review screen. */
  fraction: Decimal;
  cap: Decimal;
};

/** Order of the system lines on a payslip, around the components' own order. */
export const LINE_ORDER = {
  overtime: 500,
  absence: 600,
  leave: 610,
  siEmployee: 700,
  loan: 800,
  siEmployer: 900,
} as const;

export const SYSTEM_LINES = {
  OVERTIME: { ar: "عمل إضافي", en: "Overtime" },
  OVERTIME_REST: { ar: "عمل إضافي (راحة أو عطلة)", en: "Overtime (rest day or holiday)" },
  ABSENCE: { ar: "غياب", en: "Absence" },
  SI_EMPLOYEE: { ar: "التأمينات الاجتماعية (حصة الموظف)", en: "Social insurance (employee)" },
  SI_EMPLOYER: { ar: "التأمينات الاجتماعية (حصة صاحب العمل)", en: "Social insurance (employer)" },
} as const;

type Bases = { basic: Decimal; fixedGross: Decimal; contributory: Decimal; loanCap: Decimal };

function basesOf(segment: SalarySegment, components: ReadonlyMap<string, ComponentMeta>): Bases {
  const b = {
    basic: new Decimal(0),
    fixedGross: new Decimal(0),
    contributory: new Decimal(0),
    loanCap: new Decimal(0),
  };
  for (const l of segment.lines) {
    const c = components.get(l.componentId);
    if (!c || c.kind !== "earning" || c.nature !== "fixed") continue;
    if (c.inBasic) b.basic = b.basic.plus(l.amount);
    if (c.inFixedGross) b.fixedGross = b.fixedGross.plus(l.amount);
    if (c.inContributory) b.contributory = b.contributory.plus(l.amount);
    if (c.inLoanCap) b.loanCap = b.loanCap.plus(l.amount);
  }
  return b;
}

/** The wage bases of the salary in effect at the end of the employed period (loans, SI). */
export function wageBases(segments: readonly SalarySegment[], components: ReadonlyMap<string, ComponentMeta>): Bases {
  const last = segments[segments.length - 1];
  return last
    ? basesOf(last, components)
    : { basic: new Decimal(0), fixedGross: new Decimal(0), contributory: new Decimal(0), loanCap: new Decimal(0) };
}

const within = (d: string, r: { from: string; to: string }) => d >= r.from && d <= r.to;

export function calculatePay(input: PayInput): PayResult {
  const { period, employed, segments, components, rules } = input;
  const lines: PayLine[] = [];
  const divisor = dailyDivisor(rules.dailyRateDivisor, period.start, input.workingDays);
  const fraction = employed
    ? employedFraction(rules.prorationMethod, period.start, employed.from, employed.to)
    : new Decimal(0);
  const segmentOn = (date: string) => segments.find((s) => within(date, s)) ?? null;
  const counted = (date: string) => employed !== null && within(date, employed);

  if (!input.offCycle && employed) {
    // 3. Fixed earnings and fixed deductions: each segment's share of the employed fraction.
    const employedDays = daysInclusive(employed.from, employed.to);
    const byComponent = new Map<string, { amount: Decimal; trace: Record<string, string>[] }>();
    const last = segments[segments.length - 1];
    for (const s of segments) {
      const share = fraction.times(daysInclusive(s.from, s.to)).div(employedDays);
      for (const l of s.lines) {
        const c = components.get(l.componentId);
        if (!c || c.nature !== "fixed") continue;
        // A component that isn't prorated is paid in full at the amount in effect at the end.
        const part = c.prorate ? l.amount.times(share) : s === last ? l.amount : new Decimal(0);
        const row = byComponent.get(c.id) ?? { amount: new Decimal(0), trace: [] };
        row.amount = row.amount.plus(part);
        row.trace.push({
          from: s.from,
          to: s.to,
          monthly: l.amount.toFixed(2),
          share: c.prorate ? share.toString() : "1",
        });
        byComponent.set(c.id, row);
      }
    }
    for (const [id, row] of byComponent) {
      const c = components.get(id)!;
      const amount = round2(row.amount);
      if (amount.isZero()) continue;
      lines.push({
        lineType: c.kind,
        code: c.code,
        componentId: c.id,
        labelAr: c.nameAr,
        labelEn: c.nameEn,
        quantity: null,
        rate: null,
        amount,
        trace: { fraction: fraction.toString(), segments: row.trace },
        order: c.order,
      });
    }

    // 4. Approved overtime (§5), one line per kind of day.
    const hours = new Map<"workday" | "rest", { minutes: number; amount: Decimal; rates: Set<string> }>();
    for (const o of input.overtime) {
      const s = segmentOn(o.date);
      if (!s || !counted(o.date) || o.minutes <= 0) continue;
      const b = basesOf(s, components);
      const perHour = overtimeHourlyPay(
        rules.overtime,
        {
          basic: b.basic.div(divisor).div(rules.standardDailyHours),
          fixedGross: b.fixedGross.div(divisor).div(rules.standardDailyHours),
        },
        o.kind,
      );
      const key = o.kind === "workday" ? "workday" : "rest";
      const row = hours.get(key) ?? { minutes: 0, amount: new Decimal(0), rates: new Set<string>() };
      row.minutes += o.minutes;
      row.amount = row.amount.plus(perHour.times(o.minutes).div(60));
      row.rates.add(perHour.toString());
      hours.set(key, row);
    }
    for (const [key, row] of hours) {
      const label = key === "workday" ? SYSTEM_LINES.OVERTIME : SYSTEM_LINES.OVERTIME_REST;
      const amount = round2(row.amount);
      if (amount.isZero()) continue;
      const rate = row.rates.size === 1 ? new Decimal([...row.rates][0]!) : null;
      lines.push({
        lineType: "earning",
        code: key === "workday" ? "OVERTIME" : "OVERTIME_REST",
        componentId: null,
        labelAr: label.ar,
        labelEn: label.en,
        quantity: new Decimal(row.minutes).div(60),
        rate: rate ? round2(rate) : null,
        amount,
        trace: { minutes: row.minutes, hourlyPay: [...row.rates], mode: rules.overtime.mode, divisor },
        order: LINE_ORDER.overtime + (key === "workday" ? 0 : 1),
      });
    }

    // 5. Absences and partly paid leave × dailyRate(FIXED_GROSS); days outside employment don't count.
    let absenceDays = 0;
    let absenceAmount = new Decimal(0);
    const absenceRates = new Set<string>();
    for (const date of new Set(input.absences)) {
      const s = segmentOn(date);
      if (!s || !counted(date)) continue;
      const daily = basesOf(s, components).fixedGross.div(divisor);
      absenceDays += 1;
      absenceAmount = absenceAmount.plus(daily);
      absenceRates.add(daily.toString());
    }
    if (absenceDays > 0 && !round2(absenceAmount).isZero()) {
      lines.push({
        lineType: "deduction",
        code: "ABSENCE",
        componentId: null,
        labelAr: SYSTEM_LINES.ABSENCE.ar,
        labelEn: SYSTEM_LINES.ABSENCE.en,
        quantity: new Decimal(absenceDays),
        rate: absenceRates.size === 1 ? round2(new Decimal([...absenceRates][0]!)) : null,
        amount: round2(absenceAmount),
        trace: { days: absenceDays, divisor, base: "FIXED_GROSS" },
        order: LINE_ORDER.absence,
      });
    }
    const leave = new Map<
      string,
      { nameAr: string; nameEn: string; percent: number; days: Decimal; amount: Decimal }
    >();
    for (const d of input.leaveDays) {
      const s = segmentOn(d.date);
      if (!s || !counted(d.date) || d.payPercent >= 100) continue;
      const daily = basesOf(s, components).fixedGross.div(divisor);
      const key = `${d.key}:${d.payPercent}`;
      const row = leave.get(key) ?? {
        nameAr: d.nameAr,
        nameEn: d.nameEn,
        percent: d.payPercent,
        days: new Decimal(0),
        amount: new Decimal(0),
      };
      row.days = row.days.plus(d.fraction);
      row.amount = row.amount.plus(daily.times(d.fraction).times(new Decimal(100 - d.payPercent).div(100)));
      leave.set(key, row);
    }
    let leaveOrder = 0;
    for (const [key, row] of leave) {
      const amount = round2(row.amount);
      if (amount.isZero()) continue;
      lines.push({
        lineType: "deduction",
        code: "LEAVE",
        componentId: null,
        labelAr: `${row.nameAr} (${row.percent}٪)`,
        labelEn: `${row.nameEn} (${row.percent}%)`,
        quantity: row.days,
        rate: null,
        amount,
        trace: { key, payPercent: row.percent, divisor, base: "FIXED_GROSS" },
        order: LINE_ORDER.leave + leaveOrder++,
      });
    }

    // 6. Social insurance on the contractual contributory wage, not reduced by absences (§8).
    if (input.si && segments.length > 0) {
      const si = contributions(
        input.si.scheme,
        input.si.rates,
        input.si.member,
        wageBases(segments, components).contributory,
        employed.to,
        fraction,
      );
      if (si) {
        const trace = {
          wage: si.wage.toFixed(2),
          employeeRate: si.employeeRate.toString(),
          employerRate: si.employerRate.toString(),
          branches: si.branches,
        };
        if (!si.employee.isZero())
          lines.push({
            lineType: "deduction",
            code: "SI_EMPLOYEE",
            componentId: null,
            labelAr: SYSTEM_LINES.SI_EMPLOYEE.ar,
            labelEn: SYSTEM_LINES.SI_EMPLOYEE.en,
            quantity: null,
            rate: si.employeeRate,
            amount: si.employee,
            trace,
            order: LINE_ORDER.siEmployee,
          });
        if (!si.employer.isZero())
          lines.push({
            lineType: "employer_cost",
            code: "SI_EMPLOYER",
            componentId: null,
            labelAr: SYSTEM_LINES.SI_EMPLOYER.ar,
            labelEn: SYSTEM_LINES.SI_EMPLOYER.en,
            quantity: null,
            rate: si.employerRate,
            amount: si.employer,
            trace,
            order: LINE_ORDER.siEmployer,
          });
      }
    }

    // 7. Loan and advance installments due this period (§9).
    for (const [i, inst] of input.installments.entries()) {
      lines.push({
        lineType: "deduction",
        code: "LOAN",
        componentId: null,
        labelAr: inst.nameAr,
        labelEn: inst.nameEn,
        quantity: null,
        rate: null,
        amount: round2(inst.amount),
        trace: { installmentId: inst.id },
        order: LINE_ORDER.loan + i,
      });
    }
  }

  // 4 and 8. Variable inputs and approved adjustments, by their component's kind.
  const variable = new Map<string, Decimal>();
  for (const i of input.inputs)
    variable.set(i.componentId, (variable.get(i.componentId) ?? new Decimal(0)).plus(i.amount));
  for (const [id, total] of variable) {
    const c = components.get(id);
    const amount = round2(total);
    if (!c || amount.isZero()) continue;
    lines.push({
      lineType: c.kind,
      code: c.code,
      componentId: c.id,
      labelAr: c.nameAr,
      labelEn: c.nameEn,
      quantity: null,
      rate: null,
      amount,
      trace: { source: "input" },
      order: c.order,
    });
  }
  for (const a of input.adjustments) {
    const c = components.get(a.componentId);
    const amount = round2(a.amount);
    if (!c || amount.isZero()) continue;
    lines.push({
      lineType: c.kind,
      code: `ADJ:${c.code}`,
      componentId: c.id,
      labelAr: `${c.nameAr} (تسوية)`,
      labelEn: `${c.nameEn} (adjustment)`,
      quantity: null,
      rate: null,
      amount,
      trace: { adjustmentId: a.id, reason: a.reason },
      order: c.order + 1,
    });
  }

  lines.sort((a, b) => a.order - b.order);
  const total = (type: LineType) =>
    lines.filter((l) => l.lineType === type).reduce((s, l) => s.plus(l.amount), new Decimal(0));
  const gross = total("earning");
  const deductions = total("deduction");
  const employerCost = total("employer_cost");
  const net = gross.minus(deductions);
  // 9. The deduction cap (preset 50% of the period's earnings; VERIFY Art. 92).
  const cap = round2(gross.times(rules.deductionCapPercent).div(100));
  return {
    lines,
    gross,
    deductions,
    net,
    employerCost,
    fraction,
    cap,
    flags: {
      capExceeded: deductions.gt(cap),
      negativeNet: net.isNegative(),
      noSalary: !input.offCycle && employed !== null && segments.length === 0,
    },
  };
}
