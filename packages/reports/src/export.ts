import ExcelJS from "exceljs";
import { displayCell, labelOf } from "./engine";
import type { Cell, Column, Label, Locale, ReportResult } from "./types";

/** What an export file says about itself: the report, the filters and when it was made. */
export type ExportMeta = {
  title: Label;
  companyName?: string | null;
  /** Filter lines in the export's language, e.g. "Period: 2026-01-01 – 2026-03-31". */
  filters: string[];
  generatedAt: Date;
  locale: Locale;
};

/** Cells that start like a formula are kept as text (formula injection), as the data export does. */
export function safeText(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

function excelValue(c: Column, v: Cell, locale: Locale): string | number | Date | null {
  if (v === null || v === "") return null;
  if (c.kind === "money" || c.kind === "dec" || c.kind === "int" || c.kind === "pct") return Number(v);
  if (c.kind === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00Z`);
  return safeText(displayCell(c, v, locale));
}

const NUM_FMT: Partial<Record<Column["kind"], string>> = {
  money: "#,##0.00",
  dec: "0.00",
  int: "0",
  pct: "0.00",
  date: "yyyy-mm-dd",
};

const stamp = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");

/** The report as an Excel workbook: a title block, the table with frozen headers, and a totals row. */
export async function reportXlsx(result: ReportResult, meta: ExportMeta): Promise<Buffer> {
  const { locale } = meta;
  const wb = new ExcelJS.Workbook();
  wb.creator = "Dm HR";
  wb.created = meta.generatedAt;
  const ws = wb.addWorksheet(result.code.replace(/[^A-Za-z0-9.]/g, "").slice(0, 31), {
    views: [{ rightToLeft: locale === "ar", state: "frozen", ySplit: 4 + meta.filters.length }],
  });
  ws.addRow([safeText(labelOf(meta.title, locale))]).font = { bold: true, size: 14 };
  if (meta.companyName) ws.addRow([safeText(meta.companyName)]);
  for (const f of meta.filters) ws.addRow([safeText(f)]);
  ws.addRow([`${locale === "ar" ? "أُعد في" : "Generated"}: ${stamp(meta.generatedAt)}`]);
  if (!meta.companyName) ws.addRow([]);
  const header = ws.addRow(result.columns.map((c) => labelOf(c.label, locale)));
  header.font = { bold: true };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
  for (const r of result.rows) ws.addRow(result.columns.map((c) => excelValue(c, r[c.key] ?? null, locale)));
  if (result.totals) {
    const t = ws.addRow(
      result.columns.map((c, i) =>
        i === 0 && !(c.key in result.totals!)
          ? locale === "ar"
            ? "الإجمالي"
            : "Total"
          : excelValue(c, result.totals![c.key] ?? null, locale),
      ),
    );
    t.font = { bold: true };
  }
  result.columns.forEach((c, i) => {
    const column = ws.getColumn(i + 1);
    column.width = c.kind === "text" ? 24 : 16;
    if (NUM_FMT[c.kind]) column.numFmt = NUM_FMT[c.kind]!;
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/**
 * The report as print HTML for the worker's PDF renderer: landscape A4, headers repeated on
 * every page, right-to-left in Arabic. Fonts are inlined by the renderer (pdf/fonts.ts).
 */
export function reportHtml(result: ReportResult, meta: ExportMeta, fontCss = ""): string {
  const { locale } = meta;
  const numeric = (c: Column) => c.kind !== "text" && c.kind !== "date";
  const th = result.columns
    .map((c) => `<th class="${numeric(c) ? "num" : ""}">${esc(labelOf(c.label, locale))}</th>`)
    .join("");
  const body = result.rows
    .map(
      (r) =>
        `<tr>${result.columns
          .map((c) => `<td class="${numeric(c) ? "num" : ""}">${esc(displayCell(c, r[c.key] ?? null, locale))}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  const totals = result.totals
    ? `<tfoot><tr>${result.columns
        .map((c, i) => {
          const v = result.totals![c.key];
          const text =
            v !== undefined ? displayCell(c, v, locale) : i === 0 ? (locale === "ar" ? "الإجمالي" : "Total") : "";
          return `<td class="${numeric(c) ? "num" : ""}">${esc(text)}</td>`;
        })
        .join("")}</tr></tfoot>`
    : "";
  const empty =
    result.rows.length === 0 ? `<p class="empty">${locale === "ar" ? "لا توجد بيانات" : "No data"}</p>` : "";
  return `<!doctype html><html lang="${locale}" dir="${locale === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8"><style>
${fontCss}
@page { size: A4 landscape; margin: 12mm 10mm; }
body { font-family: "IBM Plex Sans Arabic", "IBM Plex Sans", sans-serif; font-size: 9pt; color: #0f172a; }
h1 { font-size: 14pt; margin: 0 0 4pt; }
.meta { color: #475569; margin: 0 0 8pt; }
.meta div { margin: 1pt 0; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tfoot { display: table-row-group; font-weight: 600; }
th { background: #f1f5f9; text-align: start; font-weight: 600; }
th, td { border-bottom: 1px solid #e2e8f0; padding: 3pt 4pt; vertical-align: top; }
tr { page-break-inside: avoid; }
.num { text-align: end; font-variant-numeric: tabular-nums; direction: ltr; unicode-bidi: plaintext; }
.empty { color: #475569; }
</style></head><body>
<h1>${esc(labelOf(meta.title, locale))}</h1>
<div class="meta">${meta.companyName ? `<div>${esc(meta.companyName)}</div>` : ""}${meta.filters
    .map((f) => `<div>${esc(f)}</div>`)
    .join(
      "",
    )}<div>${locale === "ar" ? "أُعد في" : "Generated"}: <span dir="ltr">${stamp(meta.generatedAt)}</span></div></div>
<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody>${totals}</table>${empty}
</body></html>`;
}
