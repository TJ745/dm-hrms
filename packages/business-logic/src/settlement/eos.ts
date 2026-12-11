import { Decimal, round2 } from "../money";
import { addDays } from "../organization/hijri";
import { addMonths } from "../leave/years";
import { daysInclusive } from "../payroll/rates";

/**
 * End-of-service and final settlement (CALCULATIONS §2, §11; MODULES L). Pure functions over
 * ISO `YYYY-MM-DD` dates and exact decimals. The tiers, exit factors, exclusion threshold and
 * notice periods are a rule set's data (D12): the Saudi preset is `SAUDI_EOS_RULES`.
 */

export const EXIT_TYPE_CODES = [
  "resignation",
  "termination",
  "termination_art80",
  "contract_expiry",
  "mutual_agreement",
  "death",
  "disability",
  "other",
] as const;
export type ExitTypeCode = (typeof EXIT_TYPE_CODES)[number];

/** Months of wage per year of service, for the years up to `upToYears` (null: every year after). */
export type EosTier = { upToYears: number | null; months: string };
/** From `minYears` of service the factor is `factor` (a decimal or a fraction such as "2/3"). */
export type FactorStep = { minYears: number; factor: string };
export type EosRules = {
  tiers: EosTier[];
  exitFactors: Record<ExitTypeCode, FactorStep[]>;
  /** Unpaid leave beyond this many days in a service year is excluded from service (§2.4). */
  excludedUnpaidLeaveThresholdDays: number;
  /** Notice periods in days (D63): what the employee and the employer must give. */
  noticeDays: { employee: number; employer: number };
};

const full: FactorStep[] = [{ minYears: 0, factor: "1" }];
const none: FactorStep[] = [{ minYears: 0, factor: "0" }];

/** The Saudi preset (CALCULATIONS §10 rows 10, 14–19; D64). VERIFY with a legal advisor. */
export const SAUDI_EOS_RULES: EosRules = {
  tiers: [
    { upToYears: 5, months: "0.5" },
    { upToYears: null, months: "1" },
  ],
  exitFactors: {
    resignation: [
      { minYears: 0, factor: "0" },
      { minYears: 2, factor: "1/3" },
      { minYears: 5, factor: "2/3" },
      { minYears: 10, factor: "1" },
    ],
    termination: full,
    termination_art80: none,
    contract_expiry: full,
    mutual_agreement: full,
    death: full,
    disability: full,
    other: full,
  },
  excludedUnpaidLeaveThresholdDays: 20,
  noticeDays: { employee: 30, employer: 60 },
};

export const SAUDI_EOS_PRESET_CODE = "SA_LABOR_LAW";

/** A factor as an exact decimal: "2/3" or "0.5". */
export function parseFactor(factor: string): Decimal {
  const m = /^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/.exec(factor);
  if (m) return new Decimal(m[1]!).div(m[2]!);
  return new Decimal(factor.trim());
}

// --- Service duration (§2) -------------------------------------------------------------------------

export type ServiceDuration = { years: number; months: number; days: number; serviceYears: Decimal };

/**
 * Service from the hire date up to and including the last working day, less excluded days,
 * as whole years, then whole months, then days (calendar arithmetic), and as decimal years
 * Y + M/12 + D/365 (kept exact, unrounded).
 */
export function serviceDuration(hireDate: string, lastWorkingDay: string, excludedDays = 0): ServiceDuration {
  const end = addDays(lastWorkingDay, 1 - excludedDays);
  if (end <= hireDate) return { years: 0, months: 0, days: 0, serviceYears: new Decimal(0) };
  let months = 0;
  // Whole months first (counted from the hire date each time, so month ends don't drift).
  while (addMonths(hireDate, months + 1) <= end) months += 1;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const days = daysInclusive(addMonths(hireDate, months), end) - 1;
  return {
    years,
    months: rest,
    days,
    serviceYears: new Decimal(years).plus(new Decimal(rest).div(12)).plus(new Decimal(days).div(365)),
  };
}

/**
 * Days excluded from service (§2.4): in each service year, approved unpaid leave beyond the
 * threshold. `unpaidDays` are the dates of unpaid leave with the fraction taken (a half day 0.5).
 * The excluded total is rounded down to whole days.
 */
export function excludedServiceDays(
  hireDate: string,
  unpaidDays: readonly { date: string; amount: Decimal }[],
  thresholdDays: number,
): number {
  const byYear = new Map<number, Decimal>();
  for (const d of unpaidDays) {
    if (d.date < hireDate) continue;
    let y = 0;
    while (addMonths(hireDate, (y + 1) * 12) <= d.date) y += 1;
    byYear.set(y, (byYear.get(y) ?? new Decimal(0)).plus(d.amount));
  }
  let excluded = new Decimal(0);
  for (const total of byYear.values())
    if (total.gt(thresholdDays)) excluded = excluded.plus(total.minus(thresholdDays));
  return excluded.floor().toNumber();
}

// --- The award (§11.1) -----------------------------------------------------------------------------

export type EosAward = {
  /** W × Σ (months per year × years in the tier), unrounded. */
  fullAward: Decimal;
  factor: Decimal;
  /** fullAward × factor, rounded half up to halalas. */
  award: Decimal;
  tiers: { upToYears: number | null; months: string; years: Decimal; amount: Decimal }[];
};

/** The factor for an exit type and service; an Art. 87 exception gives a resignation the full award (D64). */
export function exitFactor(rules: EosRules, exitType: ExitTypeCode, serviceYears: Decimal, art87 = false): Decimal {
  if (art87 && exitType === "resignation") return new Decimal(1);
  const steps = [...(rules.exitFactors[exitType] ?? full)].sort((a, b) => a.minYears - b.minYears);
  let factor = "0";
  for (const s of steps) if (serviceYears.gte(s.minYears)) factor = s.factor;
  return parseFactor(factor);
}

export function eosAward(
  rules: EosRules,
  wage: Decimal,
  serviceYears: Decimal,
  exitType: ExitTypeCode,
  art87 = false,
): EosAward {
  let from = new Decimal(0);
  let fullAward = new Decimal(0);
  const tiers: EosAward["tiers"] = [];
  for (const t of rules.tiers) {
    const to = t.upToYears === null ? serviceYears : Decimal.min(serviceYears, t.upToYears);
    const years = Decimal.max(to.minus(from), 0);
    const amount = wage.times(t.months).times(years);
    tiers.push({ upToYears: t.upToYears, months: t.months, years, amount });
    fullAward = fullAward.plus(amount);
    if (t.upToYears === null) break;
    from = new Decimal(t.upToYears);
  }
  const factor = exitFactor(rules, exitType, serviceYears, art87);
  return { fullAward, factor, award: round2(fullAward.times(factor)), tiers };
}

// --- Notice-period compensation (D63) --------------------------------------------------------------

export type NoticeCompensation = {
  /** Who had to give notice: the employee (resignation) or the employer (termination); null: none due. */
  by: "employee" | "employer" | null;
  requiredDays: number;
  servedDays: number;
  unservedDays: number;
  /** Signed: positive is owed to the employee, negative is owed by the employee. */
  amount: Decimal;
};

/**
 * Unserved notice days = notice period − days from the notice date to the last working day.
 * Amount = unserved days × monthly wage ÷ 30. A resignation owes it to the employer; a
 * termination (not Art. 80) owes it to the employee. Other exits carry no notice compensation.
 */
export function noticeCompensation(
  rules: EosRules,
  input: { exitType: ExitTypeCode; noticeGivenOn: string | null; lastWorkingDay: string; monthlyWage: Decimal },
): NoticeCompensation {
  const by = input.exitType === "resignation" ? "employee" : input.exitType === "termination" ? "employer" : null;
  if (!by) return { by, requiredDays: 0, servedDays: 0, unservedDays: 0, amount: new Decimal(0) };
  const requiredDays = rules.noticeDays[by];
  const servedDays =
    input.noticeGivenOn && input.noticeGivenOn <= input.lastWorkingDay
      ? daysInclusive(input.noticeGivenOn, input.lastWorkingDay) - 1
      : 0;
  const unservedDays = Math.max(0, requiredDays - servedDays);
  const amount = round2(input.monthlyWage.times(unservedDays).div(30));
  return { by, requiredDays, servedDays, unservedDays, amount: by === "employee" ? amount.negated() : amount };
}

/** Leave encashment (§6.4): unused days × encashment base ÷ 30, rounded half up. */
export function leaveEncashment(unusedDays: Decimal, encashmentBase: Decimal): Decimal {
  return round2(unusedDays.times(encashmentBase.div(30)));
}
