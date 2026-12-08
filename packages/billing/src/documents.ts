import { computeInvoice, isZero, type Period } from "@dmhr/business-logic";
import type { BillingInterval, InvoiceKind, InvoiceReason, Tx } from "@dmhr/database";
import { BillingError } from "./errors";
import { BILLING_EVENTS } from "./notify";
import { getSetting } from "./settings";

export type DocumentLineInput = {
  descriptionAr: string;
  descriptionEn: string;
  quantity: number;
  /** Per unit, 2 decimals. */
  unitPrice: string;
};

export type IssueInput = {
  tenantId: string;
  kind: InvoiceKind;
  reason: InvoiceReason;
  originalInvoiceId?: string;
  /** Required for credit notes (ZATCA KSA-10). */
  noteReason?: string;
  planVersionId: string;
  interval: BillingInterval;
  period: Period;
  lines: DocumentLineInput[];
  now: Date;
};

export type IssuedDocument = { id: string; number: string; total: string };

const PREFIX: Record<InvoiceKind, string> = { invoice: "INV", credit_note: "CRN" };

/** The buyer snapshot: the tenant's billing profile (PRD §4: the customer's VAT number). */
export async function buyerSnapshot(tx: Tx, tenantId: string) {
  const p = await tx.tenantBillingProfile.findUnique({ where: { tenantId } });
  if (!p) return null;
  return {
    name: p.legalName,
    vatNumber: p.vatNumber,
    crNumber: p.crNumber,
    email: p.billingEmail,
    address: {
      street: p.street,
      buildingNumber: p.building,
      district: p.district,
      city: p.city,
      postalCode: p.postalCode,
      country: p.country,
    },
  };
}

/**
 * Issues an invoice or credit note in the caller's transaction: a gapless number from the
 * locked counter, seller and buyer snapshots, lines rounded to halalas, VAT at 15%. Returns
 * null for a zero total, which is never issued (D38: no employees, nothing to invoice). The
 * document waits for ZATCA clearance, queued through the outbox.
 */
export async function issueDocument(tx: Tx, input: IssueInput): Promise<IssuedDocument | null> {
  const totals = computeInvoice(
    input.lines.map((l) => ({
      description: { ar: l.descriptionAr, en: l.descriptionEn },
      quantity: l.quantity,
      unitPrice: l.unitPrice,
    })),
  );
  if (isZero(totals.total)) return null;
  if (input.kind === "credit_note" && (!input.originalInvoiceId || !input.noteReason)) {
    throw new Error("A credit note needs the original invoice and a reason");
  }

  const seller = await getSetting(tx, "seller");
  if (!seller) throw new BillingError("SELLER_NOT_CONFIGURED");
  const buyer = await buyerSnapshot(tx, input.tenantId);
  if (!buyer) throw new BillingError("BILLING_PROFILE_REQUIRED");

  // Row lock on the counter: numbers are gapless because a rolled-back transaction releases its number.
  const [counter] = await tx.$queryRaw<{ value: bigint }[]>`
    UPDATE document_counter SET value = value + 1 WHERE key = ${input.kind} RETURNING value`;
  if (!counter) throw new Error(`document_counter row ${input.kind} is missing`);
  const number = `${PREFIX[input.kind]}-${counter.value.toString().padStart(6, "0")}`;

  const invoice = await tx.invoice.create({
    data: {
      tenantId: input.tenantId,
      kind: input.kind,
      number,
      reason: input.reason,
      originalInvoiceId: input.originalInvoiceId ?? null,
      noteReason: input.noteReason ?? null,
      planVersionId: input.planVersionId,
      interval: input.interval,
      periodStart: input.period.start,
      periodEnd: input.period.end,
      subtotal: totals.subtotal,
      vatRate: totals.vatRate,
      vatAmount: totals.vatAmount,
      total: totals.total,
      seller,
      buyer,
    },
    select: { id: true },
  });
  await tx.invoiceLine.createMany({
    data: totals.lines.map((l, i) => ({
      tenantId: input.tenantId,
      invoiceId: invoice.id,
      position: i + 1,
      descriptionAr: l.description.ar,
      descriptionEn: l.description.en,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      amount: l.amount,
      vatAmount: l.vatAmount,
    })),
  });
  await tx.invoice.update({
    where: { id: invoice.id },
    data: { status: "issued", issuedAt: input.now, dueAt: input.now },
  });
  await tx.outboxEvent.createMany({
    data: [{ tenantId: input.tenantId, type: BILLING_EVENTS.zatcaSubmit, payload: { invoiceId: invoice.id } }],
  });
  return { id: invoice.id, number, total: totals.total };
}
