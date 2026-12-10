import { Decimal } from "../money";
import { addDays } from "../organization/hijri";
import { type LeaveYearBasis, anniversaryIn, completedServiceYears, daysInMonth, leaveYearOf } from "./years";

/**
 * Accrual (CALCULATIONS §6.1). Amounts are days (or hours for compensatory leave), kept with 4
 * decimals in the ledger and rounded half up only when an entry is written.
 */

/** Entitlement by completed years of service: 21 days, then 30 after 5 years (Saudi preset). */
export type EntitlementStep = { afterYears: number; days: number };
export type AccrualMethod = "monthly" | "anniversary" | "upfront" | "none";

/** The yearly entitlement on `date`: the step with the most years already completed. */
export function entitlementOn(steps: readonly EntitlementStep[], hireDate: string, date: string): number {
  const years = completedServiceYears(hireDate, date);
  let days = 0;
  let best = -1;
  for (const s of steps) {
    if (s.afterYears <= years && s.afterYears > best) {
      best = s.afterYears;
      days = s.days;
    }
  }
  return days;
}

/** The service an accrual runs over: the employment period's first and last employed days. */
export type Service = { hireDate: string; lastDay: string | null };

const employedOn = (s: Service, date: string) => date >= s.hireDate && (s.lastDay === null || date <= s.lastDay);

/** Rounds to the ledger's 4 decimals, half up. */
export function round4(value: Decimal): Decimal {
  return value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/**
 * Monthly accrual earned from `from` to `to` (both included), by leave year. Each employed day
 * earns `entitlement(day) / 12 / daysInMonth(day)`, so a month accrues 1/12 of the yearly
 * entitlement, prorated by calendar days when service starts, ends or steps up inside it
 * (LV-01, LV-02). Not rounded: callers round each ledger entry.
 */
export function monthlyAccrual(
  steps: readonly EntitlementStep[],
  service: Service,
  basis: LeaveYearBasis,
  from: string,
  to: string,
): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (!employedOn(service, d)) continue;
    const ent = entitlementOn(steps, service.hireDate, d);
    if (ent === 0) continue;
    const year = leaveYearOf(d, basis, service.hireDate).start;
    const part = new Decimal(ent).div(12).div(daysInMonth(d));
    out.set(year, (out.get(year) ?? new Decimal(0)).plus(part));
  }
  return out;
}

/**
 * Grants for the `anniversary` and `upfront` methods falling from `from` to `to`:
 * - anniversary: the full entitlement on each anniversary of the hire date;
 * - upfront: on each leave-year start (or the hire date), the year's entitlement, prorated by
 *   the days of the year still ahead when service starts inside it.
 */
export function grantsBetween(
  method: "anniversary" | "upfront",
  steps: readonly EntitlementStep[],
  service: Service,
  basis: LeaveYearBasis,
  from: string,
  to: string,
): { date: string; yearStart: string; amount: Decimal }[] {
  const out: { date: string; yearStart: string; amount: Decimal }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (!employedOn(service, d)) continue;
    if (method === "anniversary") {
      // The hire date grants the first year; each anniversary after it grants the next.
      if (d !== service.hireDate && d !== anniversaryIn(service.hireDate, Number(d.slice(0, 4)))) continue;
      const year = leaveYearOf(d, basis, service.hireDate).start;
      out.push({ date: d, yearStart: year, amount: new Decimal(entitlementOn(steps, service.hireDate, d)) });
      continue;
    }
    const year = leaveYearOf(d, basis, service.hireDate);
    if (d !== year.start && d !== service.hireDate) continue;
    const ent = new Decimal(entitlementOn(steps, service.hireDate, d));
    const length = dayCount(year.start, year.end);
    const ahead = dayCount(d, year.end);
    out.push({ date: d, yearStart: year.start, amount: round4(ent.times(ahead).div(length)) });
  }
  return out;
}

function dayCount(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}
