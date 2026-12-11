import { Decimal, round2 } from "../money";

/**
 * Loans and advances (CALCULATIONS §9). Interest-free. Equal installments rounded to 2
 * decimals, the last one absorbing the difference, so they always add up to the principal.
 */

/** LN-01: 5,000.00 in 3 → 1,666.67, 1,666.67, 1,666.66. */
export function installmentSchedule(principal: Decimal | number | string, count: number): Decimal[] {
  const p = new Decimal(principal);
  if (!Number.isInteger(count) || count < 1) throw new RangeError("installments");
  const each = round2(p.div(count));
  const out = Array.from({ length: count - 1 }, () => each);
  out.push(p.minus(each.times(count - 1)));
  return out;
}

/** LN-02: an installment above the cap (a share of the LOAN_CAP wage) is flagged. */
export function installmentOverCap(
  installment: Decimal | number | string,
  loanCapWage: Decimal | number | string,
  capPercent: Decimal | number,
): { cap: Decimal; over: boolean } {
  const cap = round2(new Decimal(loanCapWage).times(capPercent).div(100));
  return { cap, over: new Decimal(installment).gt(cap) };
}

/** The period `n` months after `YYYY-MM`. */
export function addPeriodMonths(period: string, n: number): string {
  const y = Number(period.slice(0, 4));
  const m = Number(period.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, "0")}`;
}

/**
 * Defers one unpaid installment (MODULES K AC2): it and every later unpaid one move one period
 * on; the amounts and the total don't change.
 */
export function deferInstallments<T extends { seq: number; period: string }>(rows: readonly T[], fromSeq: number): T[] {
  return rows.map((r) => (r.seq >= fromSeq ? { ...r, period: addPeriodMonths(r.period, 1) } : r));
}
