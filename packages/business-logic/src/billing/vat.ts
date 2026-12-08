import { Decimal, format2, money, round2, sum, type MoneyInput } from "../money";

/** Saudi standard VAT rate (PRD §4). */
export const VAT_RATE = "15.00";

export interface LineInput {
  description: { en: string; ar: string };
  quantity: MoneyInput;
  unitPrice: MoneyInput;
}

export interface ComputedLine {
  description: { en: string; ar: string };
  quantity: string;
  unitPrice: string;
  /** quantity × unit price, rounded to halalas. */
  amount: string;
  /** amount × rate, rounded to halalas. */
  vatAmount: string;
  /** amount + vatAmount. */
  totalWithVat: string;
}

export interface InvoiceTotals {
  lines: ComputedLine[];
  vatRate: string;
  /** Sum of line amounts (before VAT). */
  subtotal: string;
  /** Subtotal × rate, rounded once (ZATCA BR-S-09: the category amount is computed on the category total). */
  vatAmount: string;
  total: string;
}

/**
 * Invoice totals. Each line is rounded to halalas, and VAT is computed once on
 * the rounded subtotal, as ZATCA requires for a single VAT category. Line VAT
 * amounts (KSA-11) are also given; their sum may differ from the total by a
 * halala, which ZATCA accepts.
 */
export function computeInvoice(lines: readonly LineInput[], vatRate: MoneyInput = VAT_RATE): InvoiceTotals {
  const rate = money(vatRate).div(100);
  const computed = lines.map((line) => {
    const quantity = money(line.quantity);
    const unitPrice = money(line.unitPrice);
    if (quantity.isNegative() || unitPrice.isNegative()) throw new RangeError("Line amounts must not be negative");
    const amount = round2(quantity.times(unitPrice));
    const vat = round2(amount.times(rate));
    return {
      amount,
      line: {
        description: line.description,
        quantity: quantity.toFixed(),
        unitPrice: money(line.unitPrice).toDecimalPlaces(4).toFixed(),
        amount: format2(amount),
        vatAmount: format2(vat),
        totalWithVat: format2(amount.plus(vat)),
      },
    };
  });
  const subtotal = sum(computed.map((c) => c.amount));
  const vat = round2(subtotal.times(rate));
  return {
    lines: computed.map((c) => c.line),
    vatRate: money(vatRate).toFixed(2),
    subtotal: format2(subtotal),
    vatAmount: format2(vat),
    total: format2(subtotal.plus(vat)),
  };
}

export function isZero(amount: string): boolean {
  return new Decimal(amount).isZero();
}
