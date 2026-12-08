import { emailOwners } from "@dmhr/billing";
import { Decimal } from "@dmhr/business-logic";
import type { DbClient } from "@dmhr/database";
import { objectKey, type Storage } from "@dmhr/storage";
import type { Browser } from "playwright-core";
import { z } from "zod";
import { renderPdf } from "../pdf/render";
import { invoiceHtml, type InvoiceView } from "./invoice-html";

const payload = z.object({ invoiceId: z.uuid() });
const m2 = (v: { toString(): string }) => new Decimal(v.toString()).toFixed(2);
const qty = (v: { toString(): string }) => new Decimal(v.toString()).toFixed();

/**
 * A document ZATCA cleared (outbox `billing.document_cleared`): render the bilingual PDF,
 * store it privately, and email the account owners that it's ready. Runs once per document:
 * a document that already has a PDF is skipped, so a retried job never emails twice.
 */
export async function handleDocumentCleared(
  db: DbClient,
  storage: Storage,
  browser: () => Promise<Browser>,
  appUrl: string,
  outboxId: string,
): Promise<"rendered" | "skipped"> {
  const event = await db.outboxEvent.findUnique({ where: { id: outboxId }, select: { payload: true } });
  if (!event) return "skipped";
  const { invoiceId } = payload.parse(event.payload);
  const inv = await db.invoice.findUnique({
    where: { id: invoiceId },
    include: {
      lines: { orderBy: { position: "asc" } },
      original: { select: { number: true } },
      tenant: { select: { slug: true } },
    },
  });
  if (!inv || inv.zatcaStatus !== "cleared" || !inv.zatcaQr || inv.pdfKey) return "skipped";

  const view: InvoiceView = {
    kind: inv.kind,
    number: inv.number,
    issuedAt: inv.issuedAt!,
    periodStart: inv.periodStart,
    periodEnd: inv.periodEnd,
    originalNumber: inv.original?.number ?? null,
    noteReason: inv.noteReason,
    seller: inv.seller as InvoiceView["seller"],
    buyer: inv.buyer as InvoiceView["buyer"],
    lines: inv.lines.map((l) => ({
      descriptionAr: l.descriptionAr,
      descriptionEn: l.descriptionEn,
      quantity: qty(l.quantity),
      unitPrice: m2(l.unitPrice),
      amount: m2(l.amount),
      vatAmount: m2(l.vatAmount),
    })),
    vatRate: m2(inv.vatRate),
    subtotal: m2(inv.subtotal),
    vatAmount: m2(inv.vatAmount),
    total: m2(inv.total),
    qr: inv.zatcaQr,
  };
  const pdf = await renderPdf(await browser(), invoiceHtml(view));
  const key = objectKey(inv.tenantId, "invoices", inv.id);
  await storage.put(key, pdf, "application/pdf");

  await db.$transaction(async (tx) => {
    const set = await tx.invoice.updateMany({ where: { id: inv.id, pdfKey: null }, data: { pdfKey: key } });
    if (set.count === 0) return;
    await emailOwners(tx, inv.tenantId, inv.kind === "invoice" ? "invoice_issued" : "credit_note_issued", {
      number: inv.number,
      total: view.total,
      link: `${appUrl}/${inv.tenant.slug}/billing`,
    });
  });
  return "rendered";
}
