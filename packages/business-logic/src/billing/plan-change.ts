import { Decimal, format2, money, round2, type MoneyInput } from "../money";
import { remainingFraction, type BillingInterval, type Period } from "./period";

export interface PlanPrice {
  planVersionId: string;
  interval: BillingInterval;
  /** Price per active employee for one period of `interval`. */
  unitPrice: MoneyInput;
}

/** A priced line: amount = quantity × unitPrice (ZATCA BR-KSA-EN16931-11), unit price in halalas. */
export interface ProratedLine {
  quantity: number;
  unitPrice: string;
}

export interface PlanChangeInput {
  /** The invoice that billed the current period: its period, quantity and unit price. */
  billed: { period: Period; quantity: number; unitPrice: MoneyInput } | null;
  next: PlanPrice;
  /** The subscription's current period. */
  period: Period;
  /** Active employees now. */
  quantity: number;
  at: Date;
  /** End of a fresh period of the new interval starting at `start`. */
  newPeriodEnd: (start: Date) => Date;
  intervalChanges: boolean;
}

export interface PlanChange {
  /** The unused part of what was billed (credit note), or null when nothing was billed. */
  credit: ProratedLine | null;
  /** The new plan up to the new period end. */
  charge: ProratedLine;
  /** The new plan's period: the rest of the current period, or a fresh period when the interval changes. */
  period: Period;
  /** Fraction of the billed period still to run. */
  remaining: string;
}

/** Unit price × fraction, rounded half-up to halalas. */
export function prorate(unitPrice: MoneyInput, fraction: Decimal): string {
  return format2(round2(money(unitPrice).times(fraction)));
}

/**
 * Mid-period plan change (PRD §4: prorated). The unused part of what was billed is credited
 * (a credit note against the period's invoice). The new plan is charged for the rest of the
 * same period; when the billing interval changes, a fresh period of the new interval starts
 * at the change and is charged in full. Proration is by remaining time, per employee, so
 * every line stays quantity × unit price.
 */
export function planChange(input: PlanChangeInput): PlanChange {
  if (!Number.isInteger(input.quantity) || input.quantity < 0) throw new RangeError("Invalid quantity");
  let credit: ProratedLine | null = null;
  let remaining = new Decimal(0);
  if (input.billed) {
    remaining = remainingFraction(input.billed.period, input.at);
    const unit = prorate(input.billed.unitPrice, remaining);
    if (!new Decimal(unit).isZero() && input.billed.quantity > 0)
      credit = { quantity: input.billed.quantity, unitPrice: unit };
  }
  const nextRemaining = remainingFraction(input.period, input.at);
  const charge: ProratedLine = input.intervalChanges
    ? { quantity: input.quantity, unitPrice: format2(money(input.next.unitPrice)) }
    : { quantity: input.quantity, unitPrice: prorate(input.next.unitPrice, nextRemaining) };
  return {
    credit,
    charge,
    period: input.intervalChanges
      ? { start: input.at, end: input.newPeriodEnd(input.at) }
      : { start: input.at, end: input.period.end },
    remaining: remaining.toDecimalPlaces(6).toFixed(),
  };
}
