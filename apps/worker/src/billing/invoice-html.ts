import { renderSVG } from "uqr";
import { pdfFontCss } from "../pdf/fonts";

export type InvoiceView = {
  kind: "invoice" | "credit_note";
  number: string;
  issuedAt: Date;
  periodStart: Date;
  periodEnd: Date;
  originalNumber: string | null;
  noteReason: string | null;
  seller: { nameAr: string; nameEn: string; vatNumber: string; crNumber: string; address: Address };
  buyer: { name: string; vatNumber: string | null; crNumber: string | null; address: Address };
  lines: {
    descriptionAr: string;
    descriptionEn: string;
    quantity: string;
    unitPrice: string;
    amount: string;
    vatAmount: string;
  }[];
  vatRate: string;
  subtotal: string;
  vatAmount: string;
  total: string;
  /** ZATCA's QR payload (base64 TLV). */
  qr: string;
};

type Address = {
  street: string;
  buildingNumber: string;
  district: string;
  city: string;
  postalCode: string;
  country: string;
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Riyadh date and time, Gregorian, Western digits (DESIGN_SYSTEM §3.3). */
const when = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
const day = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);

const address = (a: Address) =>
  `${esc(a.buildingNumber)} ${esc(a.street)}, ${esc(a.district)}, ${esc(a.city)} ${esc(a.postalCode)}, ${esc(a.country)}`;

/** Both languages side by side: Arabic first (right), English second. */
const label = (ar: string, en: string) => `<span class="ar">${ar}</span><span class="en">${en}</span>`;

/**
 * The tax invoice or credit note as a bilingual A4 page (PRD §4, D35): seller and buyer with
 * VAT numbers, lines with VAT, totals, and ZATCA's QR code. Self-contained: the renderer
 * blocks every network request.
 */
export function invoiceHtml(v: InvoiceView): string {
  const title = v.kind === "invoice" ? label("فاتورة ضريبية", "Tax Invoice") : label("إشعار دائن", "Credit Note");
  const qr = renderSVG(v.qr, { border: 1 });
  const rows = v.lines
    .map(
      (l) => `<tr>
        <td><div dir="rtl">${esc(l.descriptionAr)}</div><div dir="ltr" class="muted">${esc(l.descriptionEn)}</div></td>
        <td class="num">${esc(l.quantity)}</td>
        <td class="num">${esc(l.unitPrice)}</td>
        <td class="num">${esc(l.amount)}</td>
        <td class="num">${esc(v.vatRate)}%</td>
        <td class="num">${esc(l.vatAmount)}</td>
      </tr>`,
    )
    .join("");
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
${pdfFontCss()}
@page { size: A4; margin: 16mm 14mm; }
body { font-family: "IBM Plex Sans Arabic", "IBM Plex Sans", sans-serif; font-size: 10pt; color: #0f172a; }
.ar { display: block; } .en { display: block; font-family: "IBM Plex Sans", sans-serif; direction: ltr; color: #475569; font-size: 0.85em; }
h1 { font-size: 18pt; margin: 0 0 4mm; } h1 .en { font-size: 11pt; }
.head { display: flex; justify-content: space-between; gap: 8mm; align-items: flex-start; }
.qr svg { width: 34mm; height: 34mm; }
.meta td { padding: 1mm 0 1mm 4mm; vertical-align: top; }
.parties { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; margin: 6mm 0; }
.party { border: 1px solid #cbd5e1; border-radius: 2mm; padding: 3mm; }
.party h2 { font-size: 10pt; margin: 0 0 2mm; }
table.lines { width: 100%; border-collapse: collapse; }
table.lines th, table.lines td { border-bottom: 1px solid #e2e8f0; padding: 2mm; text-align: start; vertical-align: top; }
table.lines th { background: #f1f5f9; font-weight: 600; }
.num { text-align: end; direction: ltr; unicode-bidi: isolate; font-variant-numeric: tabular-nums; white-space: nowrap; }
.muted { color: #475569; font-size: 0.85em; }
.totals { margin-top: 4mm; margin-inline-start: auto; width: 60%; border-collapse: collapse; }
.totals td { padding: 1.5mm 2mm; } .totals tr.grand td { font-weight: 700; border-top: 2px solid #0f172a; }
.ltr { direction: ltr; unicode-bidi: isolate; }
</style></head><body>
<div class="head">
  <div>
    <h1>${title}</h1>
    <table class="meta">
      <tr><td>${label("رقم المستند", "Number")}</td><td class="ltr">${esc(v.number)}</td></tr>
      <tr><td>${label("تاريخ الإصدار", "Issue date")}</td><td class="ltr">${when(v.issuedAt)}</td></tr>
      <tr><td>${label("فترة التوريد", "Supply period")}</td><td class="ltr">${day(v.periodStart)} – ${day(v.periodEnd)}</td></tr>
      ${
        v.originalNumber
          ? `<tr><td>${label("الفاتورة الأصلية", "Original invoice")}</td><td class="ltr">${esc(v.originalNumber)}</td></tr>
             <tr><td>${label("السبب", "Reason")}</td><td>${esc(v.noteReason ?? "")}</td></tr>`
          : ""
      }
    </table>
  </div>
  <div class="qr">${qr}</div>
</div>
<div class="parties">
  <div class="party">
    <h2>${label("البائع", "Seller")}</h2>
    <div>${esc(v.seller.nameAr)}</div><div class="en">${esc(v.seller.nameEn)}</div>
    <div class="ltr">${address(v.seller.address)}</div>
    <div>${label("الرقم الضريبي", "VAT number")}<span class="ltr">${esc(v.seller.vatNumber)}</span></div>
    <div>${label("السجل التجاري", "CR number")}<span class="ltr">${esc(v.seller.crNumber)}</span></div>
  </div>
  <div class="party">
    <h2>${label("المشتري", "Buyer")}</h2>
    <div>${esc(v.buyer.name)}</div>
    <div class="ltr">${address(v.buyer.address)}</div>
    ${v.buyer.vatNumber ? `<div>${label("الرقم الضريبي", "VAT number")}<span class="ltr">${esc(v.buyer.vatNumber)}</span></div>` : ""}
    ${v.buyer.crNumber ? `<div>${label("السجل التجاري", "CR number")}<span class="ltr">${esc(v.buyer.crNumber)}</span></div>` : ""}
  </div>
</div>
<table class="lines">
  <thead><tr>
    <th>${label("الوصف", "Description")}</th>
    <th class="num">${label("الكمية", "Qty")}</th>
    <th class="num">${label("سعر الوحدة", "Unit price")}</th>
    <th class="num">${label("المبلغ الخاضع للضريبة", "Taxable amount")}</th>
    <th class="num">${label("نسبة الضريبة", "VAT rate")}</th>
    <th class="num">${label("مبلغ الضريبة", "VAT")}</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>
<table class="totals">
  <tr><td>${label("الإجمالي غير شامل الضريبة", "Total excluding VAT")}</td><td class="num">SAR ${esc(v.subtotal)}</td></tr>
  <tr><td>${label(`ضريبة القيمة المضافة ${esc(v.vatRate)}%`, `VAT ${esc(v.vatRate)}%`)}</td><td class="num">SAR ${esc(v.vatAmount)}</td></tr>
  <tr class="grand"><td>${label("الإجمالي شامل الضريبة", "Total including VAT")}</td><td class="num">SAR ${esc(v.total)}</td></tr>
</table>
</body></html>`;
}
