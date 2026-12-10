import { Decimal } from "../money";
import { addDays } from "../organization/hijri";
import { round4 } from "./accrual";
import { addMonths } from "./years";

// ---------------------------------------------------------------------------------------------
// Counting the days of a request (MODULES I "Applications", AC2)
// ---------------------------------------------------------------------------------------------

export type LeaveCounting = "working_days" | "calendar_days";
export type LeaveUnit = "day" | "half_day" | "hour";

/** What a date is for the employee: from the schedule, the work calendar and holidays. */
export type CalendarDay = { date: string; employed: boolean; kind: "work" | "rest" | "holiday" };

export type CountedDay = { date: string; fraction: number };

export type CountResult =
  { ok: true; days: CountedDay[]; total: number } | { ok: false; reason: "notEmployed" | "nothingToCount" };

/**
 * The days a request takes: working days only (rest days and public holidays inside the range
 * don't count), or every calendar day. `startHalf` takes only the second half of the first day
 * and `endHalf` only the first half of the last day; a one-day request with either is a half day.
 */
export function countLeaveDays(
  days: readonly CalendarDay[],
  options: { counting: LeaveCounting; startHalf: boolean; endHalf: boolean },
): CountResult {
  if (days.some((d) => !d.employed)) return { ok: false, reason: "notEmployed" };
  const first = days[0]?.date;
  const last = days.at(-1)?.date;
  const counted: CountedDay[] = [];
  for (const d of days) {
    if (options.counting === "working_days" && d.kind !== "work") continue;
    const half = (d.date === first && options.startHalf) || (d.date === last && options.endHalf);
    counted.push({ date: d.date, fraction: half ? 0.5 : 1 });
  }
  const total = counted.reduce((s, d) => s + d.fraction, 0);
  return total > 0 ? { ok: true, days: counted, total } : { ok: false, reason: "nothingToCount" };
}

// ---------------------------------------------------------------------------------------------
// Year end (CALCULATIONS §6.2)
// ---------------------------------------------------------------------------------------------

export type ExcessAction = "expire" | "encash";

/**
 * What happens to a leave year's remaining balance when it ends (LV-04): up to the cap carries
 * into the next year, the rest expires or is marked for encashment. No cap carries everything
 * (the Saudi preset). A negative balance carries over as it is, so the debt isn't lost.
 */
export function yearEnd(
  remaining: Decimal,
  capDays: Decimal | null,
  excess: ExcessAction,
): { carry: Decimal; expire: Decimal; encash: Decimal } {
  const zero = new Decimal(0);
  if (remaining.lte(0) || capDays === null || remaining.lte(capDays)) {
    return { carry: round4(remaining), expire: zero, encash: zero };
  }
  const over = round4(remaining.minus(capDays));
  return {
    carry: round4(capDays),
    expire: excess === "expire" ? over : zero,
    encash: excess === "encash" ? over : zero,
  };
}

/**
 * Carried days expire `months` after the year they were carried into began. Usage takes carried
 * days first, so what expires is the carried amount less what was used before the expiry date.
 */
export function carriedToExpire(carried: Decimal, usedBeforeExpiry: Decimal): Decimal {
  const left = carried.minus(usedBeforeExpiry);
  return left.gt(0) ? round4(left) : new Decimal(0);
}

/** The date carried days expire on, when the policy sets an expiry. */
export function carryExpiryDate(yearStart: string, months: number): string {
  return addMonths(yearStart, months);
}

// ---------------------------------------------------------------------------------------------
// Sick-pay tiers (CALCULATIONS §6.3)
// ---------------------------------------------------------------------------------------------

/** Pay by tier inside one sick-leave year: preset 30 days at 100%, 60 at 75%, 30 unpaid. */
export type PayTier = { days: number; percent: number };
export type TierYearBasis = "rolling" | "service" | "calendar";

/**
 * The pay percent of each new day, given the sick days already taken in the same sick-leave
 * year. A half day straddling two tiers gets the average of the two. Past the last tier there
 * is no sick leave left in the year (`exceeded`).
 */
export function assignTiers(
  previousDays: number,
  days: readonly CountedDay[],
  tiers: readonly PayTier[],
): { ok: true; days: (CountedDay & { payPercent: number })[] } | { ok: false; reason: "exceeded" } {
  const limit = tiers.reduce((s, t) => s + t.days, 0);
  let used = previousDays;
  const out: (CountedDay & { payPercent: number })[] = [];
  for (const d of days) {
    let pay = 0;
    let left = d.fraction;
    while (left > 1e-9) {
      if (used >= limit - 1e-9) return { ok: false, reason: "exceeded" };
      let start = 0;
      let tier = tiers[0]!;
      for (const t of tiers) {
        if (used < start + t.days - 1e-9) {
          tier = t;
          break;
        }
        start += t.days;
      }
      const room = start + tier.days - used;
      const take = Math.min(left, room);
      pay += take * tier.percent;
      used += take;
      left -= take;
    }
    out.push({ ...d, payPercent: Math.round((pay / d.fraction) * 100) / 100 });
  }
  return { ok: true, days: out };
}

/**
 * Rolling sick-leave years: the first sick day opens a 12-month year; the first sick day after
 * it ends opens the next. Returns the start of the year `date` falls in, given the earlier sick
 * days (sorted, any order accepted).
 */
export function rollingSickYearStart(earlierSickDates: readonly string[], date: string): string {
  const dates = [...earlierSickDates].filter((d) => d < date).sort();
  let start: string | null = null;
  for (const d of [...dates, date]) {
    if (start === null || d > addDays(addMonths(start, 12), -1)) start = d;
  }
  return start!;
}
