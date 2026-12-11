import { pdfFontCss } from "../pdf/fonts";

export type PayslipView = {
  companyNameAr: string;
  companyNameEn: string;
  period: string;
  offCycle: boolean;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  lines: {
    lineType: "earning" | "deduction";
    labelAr: string;
    labelEn: string;
    quantity: string | null;
    amount: string;
  }[];
  gross: string;
  deductions: string;
  net: string;
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Both languages: Arabic first (right), English under it. */
const label = (ar: string, en: string) => `<span class="ar">${ar}</span><span class="en">${en}</span>`;

const rows = (lines: PayslipView["lines"]) =>
  lines
    .map(
      (l) => `<tr>
        <td>${label(esc(l.labelAr), esc(l.labelEn))}</td>
        <td class="num">${l.quantity ? esc(l.quantity) : ""}</td>
        <td class="num">${esc(l.amount)}</td>
      </tr>`,
    )
    .join("");

/**
 * The bilingual A4 payslip (MODULES J): company, period, employee, earnings and deductions with
 * their totals, and net pay. The employer's contributions are not on it. Self-contained: the
 * renderer blocks every network request.
 */
export function payslipHtml(v: PayslipView): string {
  const earnings = v.lines.filter((l) => l.lineType === "earning");
  const deductions = v.lines.filter((l) => l.lineType === "deduction");
  const title = v.offCycle ? label("قسيمة راتب (خارج الدورة)", "Payslip (off-cycle)") : label("قسيمة راتب", "Payslip");
  const head = `<thead><tr><th>${label("البند", "Item")}</th><th class="num">${label("الكمية", "Qty")}</th><th class="num">${label("المبلغ", "Amount")}</th></tr></thead>`;
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
${pdfFontCss()}
@page { size: A4; margin: 16mm 14mm; }
body { font-family: "IBM Plex Sans Arabic", "IBM Plex Sans", sans-serif; font-size: 10pt; color: #0f172a; }
.ar { display: block; } .en { display: block; font-family: "IBM Plex Sans", sans-serif; direction: ltr; color: #475569; font-size: 0.85em; }
h1 { font-size: 18pt; margin: 0 0 4mm; } h1 .en { font-size: 11pt; }
h2 { font-size: 11pt; margin: 6mm 0 2mm; }
.meta { border-collapse: collapse; margin-bottom: 4mm; }
.meta td { padding: 1mm 0 1mm 6mm; vertical-align: top; }
table.lines { width: 100%; border-collapse: collapse; }
table.lines th, table.lines td { border-bottom: 1px solid #e2e8f0; padding: 2mm; text-align: start; vertical-align: top; }
table.lines th { background: #f1f5f9; font-weight: 600; }
table.lines tr.total td { font-weight: 700; border-top: 1px solid #94a3b8; }
.num { text-align: end; direction: ltr; unicode-bidi: isolate; font-variant-numeric: tabular-nums; white-space: nowrap; }
.net { margin-top: 6mm; border: 2px solid #0f172a; border-radius: 2mm; padding: 3mm; display: flex; justify-content: space-between; align-items: center; font-size: 13pt; font-weight: 700; }
.ltr { direction: ltr; unicode-bidi: isolate; }
</style></head><body>
<h1>${title}</h1>
<table class="meta">
  <tr><td>${label("المنشأة", "Company")}</td><td>${label(esc(v.companyNameAr), esc(v.companyNameEn))}</td></tr>
  <tr><td>${label("الفترة", "Period")}</td><td class="ltr">${esc(v.period)}</td></tr>
  <tr><td>${label("الموظف", "Employee")}</td><td>${label(esc(v.nameAr), esc(v.nameEn))}</td></tr>
  <tr><td>${label("الرقم الوظيفي", "Employee number")}</td><td class="ltr">${esc(v.employeeNumber)}</td></tr>
</table>
<h2>${label("الاستحقاقات", "Earnings")}</h2>
<table class="lines">${head}<tbody>${rows(earnings)}
  <tr class="total"><td>${label("إجمالي الاستحقاقات", "Total earnings")}</td><td></td><td class="num">${esc(v.gross)}</td></tr>
</tbody></table>
<h2>${label("الاستقطاعات", "Deductions")}</h2>
<table class="lines">${head}<tbody>${rows(deductions)}
  <tr class="total"><td>${label("إجمالي الاستقطاعات", "Total deductions")}</td><td></td><td class="num">${esc(v.deductions)}</td></tr>
</tbody></table>
<div class="net"><div>${label("صافي الراتب", "Net pay")}</div><div class="num">SAR ${esc(v.net)}</div></div>
</body></html>`;
}
