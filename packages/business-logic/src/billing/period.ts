import { Decimal } from "../money";

export const BILLING_INTERVALS = ["monthly", "annual"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export interface Period {
  start: Date;
  end: Date;
}

const MONTHS: Record<BillingInterval, number> = { monthly: 1, annual: 12 };

/**
 * The end of the k-th period after the anchor, in UTC. Computed from the anchor
 * every time so that short months never shift later periods: an anchor on
 * 31 January gives 28/29 February, then 31 March.
 */
export function periodBoundary(anchor: Date, interval: BillingInterval, k: number): Date {
  const months = anchor.getUTCMonth() + MONTHS[interval] * k;
  const year = anchor.getUTCFullYear() + Math.floor(months / 12);
  const month = ((months % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(anchor.getUTCDate(), lastDay),
      anchor.getUTCHours(),
      anchor.getUTCMinutes(),
      anchor.getUTCSeconds(),
      anchor.getUTCMilliseconds(),
    ),
  );
}

/** The billing period that contains `at` (start inclusive, end exclusive). */
export function periodContaining(anchor: Date, interval: BillingInterval, at: Date): Period {
  if (at < anchor) throw new RangeError("The date is before the billing anchor");
  const months = (at.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + at.getUTCMonth() - anchor.getUTCMonth();
  let k = Math.max(0, Math.floor(months / MONTHS[interval]) - 1);
  while (periodBoundary(anchor, interval, k + 1) <= at) k += 1;
  return { start: periodBoundary(anchor, interval, k), end: periodBoundary(anchor, interval, k + 1) };
}

/** The period that follows `period`, on the same anchor. */
export function nextPeriod(anchor: Date, interval: BillingInterval, period: Period): Period {
  return periodContaining(anchor, interval, period.end);
}

/**
 * Share of the period still to run at `at`, by elapsed time, as an exact
 * decimal between 0 and 1.
 */
export function remainingFraction(period: Period, at: Date): Decimal {
  const total = period.end.getTime() - period.start.getTime();
  if (total <= 0) throw new RangeError("Empty billing period");
  const clamped = Math.min(Math.max(at.getTime(), period.start.getTime()), period.end.getTime());
  return new Decimal(period.end.getTime() - clamped).div(total);
}
