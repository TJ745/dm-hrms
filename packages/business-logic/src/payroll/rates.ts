import { Decimal } from "../money";
import { daysInMonth } from "../leave/years";

/**
 * Rates and proration (CALCULATIONS §3). Dates are ISO `YYYY-MM-DD` strings in the company's
 * calendar. Nothing here rounds: lines are rounded once, at the end (§1.1).
 */

export type ProrationMethod = "CALENDAR_DAYS" | "THIRTY_DAY";
export type DailyRateDivisor = "THIRTY" | "CALENDAR_DAYS" | "WORKING_DAYS";

const DAY_MS = 86_400_000;
const utc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

/** Days from `from` to `to`, both included (0 when `to` is before `from`). */
export function daysInclusive(from: string, to: string): number {
  return Math.max(0, Math.round((utc(to) - utc(from)) / DAY_MS) + 1);
}

export const maxDate = (a: string, b: string) => (a > b ? a : b);
export const minDate = (a: string, b: string) => (a < b ? a : b);

/** The part of [from, to] inside [start, end]; null when they don't meet. */
export function clip(from: string, to: string | null, start: string, end: string): { from: string; to: string } | null {
  const f = maxDate(from, start);
  const t = to === null ? end : minDate(to, end);
  return f <= t ? { from: f, to: t } : null;
}

/**
 * The paid fraction of a month for an employee employed from `from` to `to` inside it (§3.2):
 * `CALENDAR_DAYS` counts calendar days; `THIRTY_DAY` is 30 less the calendar days before the
 * start and after the end, over 30, and a full month is always 30/30.
 */
export function employedFraction(method: ProrationMethod, periodStart: string, from: string, to: string): Decimal {
  const monthDays = daysInMonth(periodStart);
  const periodEnd = `${periodStart.slice(0, 8)}${String(monthDays).padStart(2, "0")}`;
  if (from <= periodStart && to >= periodEnd) return new Decimal(1);
  if (method === "CALENDAR_DAYS") return new Decimal(daysInclusive(from, to)).div(monthDays);
  const before = daysInclusive(periodStart, from) - 1;
  const after = daysInclusive(to, periodEnd) - 1;
  return Decimal.max(0, new Decimal(30 - before - after)).div(30);
}

/** The divisor of a monthly amount for one day's pay (§3.1; preset 30). */
export function dailyDivisor(divisor: DailyRateDivisor, periodStart: string, workingDays: number): number {
  if (divisor === "THIRTY") return 30;
  if (divisor === "CALENDAR_DAYS") return daysInMonth(periodStart);
  return Math.max(1, workingDays);
}

export function dailyRate(monthly: Decimal, divisor: number): Decimal {
  return monthly.div(divisor);
}

/** hourlyRate(base) = dailyRate(base) / standardDailyHours (preset 8, so 240 a month). */
export function hourlyRate(monthly: Decimal, divisor: number, standardDailyHours: Decimal | number): Decimal {
  return monthly.div(divisor).div(standardDailyHours);
}

export type OvertimeRules = {
  mode: "ART_107" | "MULTIPLIER";
  grossFactor: Decimal | number;
  basicFactor: Decimal | number;
  multiplier: Decimal | number;
  base: "BASIC" | "FIXED_GROSS";
  restDayMultiplier: Decimal | number | null;
};

/**
 * Pay for one overtime hour (§5.2). ART_107: a × hourly(FIXED_GROSS) + b × hourly(BASIC);
 * MULTIPLIER: m × hourly(base), with the rest-day multiplier on rest days and holidays when set.
 */
export function overtimeHourlyPay(
  rules: OvertimeRules,
  hourly: { basic: Decimal; fixedGross: Decimal },
  kind: "workday" | "rest_day" | "holiday",
): Decimal {
  if (rules.mode === "ART_107")
    return hourly.fixedGross.times(rules.grossFactor).plus(hourly.basic.times(rules.basicFactor));
  const base = rules.base === "BASIC" ? hourly.basic : hourly.fixedGross;
  const m = kind !== "workday" && rules.restDayMultiplier !== null ? rules.restDayMultiplier : rules.multiplier;
  return base.times(m);
}
