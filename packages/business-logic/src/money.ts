import DecimalBase from "decimal.js";

/**
 * Money arithmetic (ADR-0010): exact decimals, never floating point.
 * Stored as numeric(19,4); rounded half-up to 2 decimals (halalas) per line.
 */
export const Decimal = DecimalBase.clone({ precision: 40, rounding: DecimalBase.ROUND_HALF_UP });
export type Decimal = InstanceType<typeof Decimal>;
export type MoneyInput = string | number | Decimal;

const MONEY = /^-?\d{1,15}(\.\d{1,4})?$/;

/** Parses a money value. Strings must be plain decimals with at most 4 places. */
export function money(value: MoneyInput): Decimal {
  if (typeof value === "string" && !MONEY.test(value)) throw new RangeError(`Invalid amount: ${value}`);
  if (typeof value === "number" && !Number.isFinite(value)) throw new RangeError("Invalid amount");
  return new Decimal(value);
}

/** Rounds half-up to halalas (2 decimals). */
export function round2(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Fixed 2-decimal string, e.g. "15.00". */
export function format2(value: Decimal): string {
  return round2(value).toFixed(2);
}

/** Fixed 4-decimal string for numeric(19,4) columns. */
export function format4(value: Decimal): string {
  return value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);
}

export function sum(values: readonly Decimal[]): Decimal {
  return values.reduce((total, v) => total.plus(v), new Decimal(0));
}
