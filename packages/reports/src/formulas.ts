import { serviceDuration } from "@dmhr/business-logic";
import Decimal from "decimal.js";

/**
 * The report formulas of D77 (CALCULATIONS §13). Pure, so the golden cases test them alone.
 * Rates are percentages rounded half-up to 2 decimals; null when the base is zero.
 */

const pct = (part: number, whole: number): number | null =>
  whole === 0 ? null : new Decimal(part).times(100).div(whole).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();

/** Turnover = leavers in the period ÷ average headcount ((start + end) ÷ 2). */
export function turnoverRate(leavers: number, headcountStart: number, headcountEnd: number): number | null {
  return pct(leavers, (headcountStart + headcountEnd) / 2);
}

/** Retention = employed on the start date and still employed on the end date ÷ headcount on the start date. */
export function retentionRate(retained: number, headcountStart: number): number | null {
  return pct(retained, headcountStart);
}

/** Attendance rate = days present (late and partial included) ÷ scheduled working days. */
export function attendanceRate(presentDays: number, scheduledDays: number): number | null {
  return pct(presentDays, scheduledDays);
}

/** Years of service from the hire date to a date, as the end-of-service calculation counts them. */
export function tenureYears(hireDate: string, asOf: string): number {
  if (asOf < hireDate) return 0;
  return new Decimal(serviceDuration(hireDate, asOf).serviceYears).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}

/** Average tenure = mean years of service of the active employees on the end date. */
export function averageTenure(years: readonly number[]): number | null {
  if (years.length === 0) return null;
  const sum = years.reduce((s, y) => s.plus(y), new Decimal(0));
  return sum.div(years.length).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}

/**
 * Leave liability = available days × the daily wage of leave encashment (the monthly
 * encashment base ÷ 30, as the final settlement pays it). A negative balance owes nothing.
 */
export function leaveLiability(
  days: Decimal.Value,
  monthlyEncashmentBase: Decimal.Value,
): { dailyWage: string; amount: string } {
  const daily = new Decimal(monthlyEncashmentBase).div(30);
  const owed = Decimal.max(new Decimal(days), 0).times(monthlyEncashmentBase).div(30);
  return {
    dailyWage: daily.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    amount: owed.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
  };
}

/** Voluntary exits are resignations (D77); every other exit type is involuntary. */
export const isVoluntary = (exitType: string | null): boolean => exitType === "resignation";

/** Change between two amounts, and the change as a percentage of the earlier one. */
export function variance(
  previous: Decimal.Value,
  current: Decimal.Value,
): { change: string; changePct: number | null } {
  const p = new Decimal(previous);
  const change = new Decimal(current).minus(p);
  return {
    change: change.toFixed(2),
    changePct: p.isZero() ? null : change.times(100).div(p.abs()).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
  };
}
