// Phase 4 spike 6 (ARCHITECTURE §18): headless Chromium renders an Arabic RTL payslip with embedded fonts.
// Usage: pnpm --filter @dmhr/worker spike:pdf <output-dir>
// Figures are the PAY-01 worked example from CALCULATIONS.md. All names are fictional.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pdfFontCss } from "../src/pdf/fonts";
import { launchPdfBrowser, renderPdf } from "../src/pdf/render";

const outDir = path.resolve(process.argv[2] ?? "spike-output");
mkdirSync(outDir, { recursive: true });

type Line = [label: string, amount: string];
type Slip = {
  lang: "ar" | "en";
  title: string;
  company: string;
  meta: [string, string][];
  earningsTitle: string;
  earnings: Line[];
  earningsTotal: Line;
  deductionsTitle: string;
  deductions: Line[];
  deductionsTotal: Line;
  net: Line;
  footer: string;
};

const ar: Slip = {
  lang: "ar",
  title: "كشف الراتب — مارس 2026",
  company: "سهم للخدمات اللوجستية · مجموعة سهم",
  meta: [
    ["الموظف", "فيصل الغامدي <bdi>(Faisal Al-Ghamdi)</bdi>"],
    ["الرقم الوظيفي", "<bdi>SHM-0119</bdi>"],
    ["المسمى", "مشرف مبيعات · المقر الرئيسي بالرياض"],
    ["الحساب البنكي", '<bdi dir="ltr">SA03 •••• •••• 7519</bdi>'],
    ["تاريخ الإصدار", "الأحد 29 مارس 2026 · 10 شوال 1447"],
  ],
  earningsTitle: "الاستحقاقات",
  earnings: [
    ["الراتب الأساسي", "10,000.00"],
    ["بدل السكن", "2,500.00"],
    ["بدل النقل", "1,000.00"],
    ["العمل الإضافي · 10 ساعات معتمدة", "770.83"],
  ],
  earningsTotal: ["إجمالي الاستحقاقات", "14,270.83"],
  deductionsTitle: "الاستقطاعات",
  deductions: [
    ["غياب · يومان × 450.00", "−900.00"],
    ["التأمينات الاجتماعية · 9.75٪ من 12,500.00", "−1,218.75"],
    ["قسط السلفة · 3 من 12", "−500.00"],
  ],
  deductionsTotal: ["إجمالي الاستقطاعات", "−2,618.75"],
  net: ["صافي الراتب", "11,652.08 ر.س"],
  footer: "هذا الكشف صادر إلكترونيًا من نظام Dm HR ولا يحتاج إلى توقيع.",
};

const en: Slip = {
  lang: "en",
  title: "Payslip — March 2026",
  company: "Sahm Logistics · Sahm Group",
  meta: [
    ["Employee", "Faisal Al-Ghamdi <bdi>(فيصل الغامدي)</bdi>"],
    ["Employee number", "SHM-0119"],
    ["Position", "Sales Supervisor · Riyadh HQ"],
    ["Bank account", "SA03 •••• •••• 7519"],
    ["Issued", "Sun 29 Mar 2026 · 10 Shawwal 1447"],
  ],
  earningsTitle: "Earnings",
  earnings: [
    ["Basic salary", "10,000.00"],
    ["Housing allowance", "2,500.00"],
    ["Transport allowance", "1,000.00"],
    ["Overtime · 10 approved hours", "770.83"],
  ],
  earningsTotal: ["Total earnings", "14,270.83"],
  deductionsTitle: "Deductions",
  deductions: [
    ["Absence · 2 days × 450.00", "−900.00"],
    ["Social insurance · 9.75% of 12,500.00", "−1,218.75"],
    ["Loan installment · 3 of 12", "−500.00"],
  ],
  deductionsTotal: ["Total deductions", "−2,618.75"],
  net: ["Net pay", "SAR 11,652.08"],
  footer: "This payslip was issued electronically by Dm HR and needs no signature.",
};

// Spike-only template: every value above is a trusted literal. Real templates escape all data.
function html(s: Slip): string {
  const rows = (lines: Line[]) => lines.map(([l, a]) => `<tr><td>${l}</td><td class="amt">${a}</td></tr>`).join("");
  return `<!doctype html><html lang="${s.lang}" dir="${s.lang === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8"><style>
${pdfFontCss()}
@page{size:A4;margin:18mm 16mm}
body{font-family:${s.lang === "ar" ? '"IBM Plex Sans Arabic","IBM Plex Sans"' : '"IBM Plex Sans","IBM Plex Sans Arabic"'};font-size:11pt;line-height:${s.lang === "ar" ? 1.7 : 1.45};color:#0F172A;margin:0}
header{border-bottom:3px solid #0F766E;padding-bottom:10px;margin-bottom:14px}
h1{font-size:18pt;margin:0 0 2px;font-weight:700}
.company{color:#475569}
dl{display:grid;grid-template-columns:max-content 1fr;gap:3px 16px;margin:0 0 16px}
dt{color:#475569}dd{margin:0;font-weight:600}
h2{font-size:11pt;color:#475569;margin:14px 0 4px;font-weight:600}
table{width:100%;border-collapse:collapse}
td{padding:5px 0;border-bottom:1px solid #E2E8F0}
.amt{text-align:end;font-variant-numeric:tabular-nums;white-space:nowrap;direction:ltr;unicode-bidi:isolate}
tr.total td{font-weight:700;border-bottom:2px solid #CBD5E1}
.net{display:flex;justify-content:space-between;margin-top:16px;padding:10px 14px;background:#F0FDFA;border:1px solid #99F6E4;border-radius:6px;font-size:14pt;font-weight:700}
.net .amt{direction:${s.lang === "ar" ? "rtl" : "ltr"}}
footer{margin-top:24px;font-size:9pt;color:#64748B}
</style></head><body>
<header><h1>${s.title}</h1><div class="company">${s.company}</div></header>
<dl>${s.meta.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
<h2>${s.earningsTitle}</h2><table>${rows(s.earnings)}<tr class="total"><td>${s.earningsTotal[0]}</td><td class="amt">${s.earningsTotal[1]}</td></tr></table>
<h2>${s.deductionsTitle}</h2><table>${rows(s.deductions)}<tr class="total"><td>${s.deductionsTotal[0]}</td><td class="amt">${s.deductionsTotal[1]}</td></tr></table>
<div class="net"><span>${s.net[0]}</span><span class="amt">${s.net[1]}</span></div>
<footer>${s.footer}</footer>
</body></html>`;
}

const browser = await launchPdfBrowser();
try {
  for (const slip of [ar, en]) {
    const started = performance.now();
    const pdf = await renderPdf(browser, html(slip));
    const file = path.join(outDir, `payslip-PAY-01-${slip.lang}.pdf`);
    writeFileSync(file, pdf);
    console.log(`✔ ${file} (${(pdf.length / 1024).toFixed(0)} KB, ${Math.round(performance.now() - started)} ms)`);
  }
} finally {
  await browser.close();
}
