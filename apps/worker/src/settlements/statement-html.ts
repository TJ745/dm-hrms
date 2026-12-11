import { pdfFontCss } from "../pdf/fonts";

export type StatementView = {
  companyNameAr: string;
  companyNameEn: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  hireDate: string;
  noticeGivenOn: string | null;
  lastWorkingDay: string;
  exitType: string;
  art87: boolean;
  service: { years: number; months: number; days: number; serviceYears: string; excludedDays: number };
  eosWage: string;
  ruleSetAr: string;
  ruleSetEn: string;
  lines: {
    kind: string;
    description: string | null;
    amount: string;
    calculatedAmount: string;
    overrideReason: string | null;
    detailAr: string;
    detailEn: string;
  }[];
  total: string;
  lockedOn: string;
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Both languages: Arabic first (right), English under it. */
const label = (ar: string, en: string) => `<span class="ar">${ar}</span><span class="en">${en}</span>`;

export const EXIT_TYPE_LABELS: Record<string, [string, string]> = {
  resignation: ["استقالة", "Resignation"],
  termination: ["إنهاء من صاحب العمل", "Ended by the employer"],
  termination_art80: ["فصل وفق المادة 80", "Dismissal under Article 80"],
  contract_expiry: ["انتهاء العقد", "Contract expiry"],
  mutual_agreement: ["اتفاق الطرفين", "Mutual agreement"],
  death: ["وفاة", "Death"],
  disability: ["عجز", "Disability"],
  other: ["أخرى", "Other"],
};

export const LINE_LABELS: Record<string, [string, string]> = {
  unpaid_salary: ["الراتب غير المدفوع (صافي)", "Unpaid salary (net)"],
  eos: ["مكافأة نهاية الخدمة", "End-of-service award"],
  leave_encashment: ["بدل الإجازات غير المستخدمة", "Leave encashment"],
  notice_compensation: ["تعويض مهلة الإشعار", "Notice-period compensation"],
  loan_recovery: ["استرداد القروض والسلف", "Loan and advance recovery"],
  manual_earning: ["استحقاق آخر", "Other earning"],
  manual_deduction: ["استقطاع آخر", "Other deduction"],
};

/**
 * The bilingual A4 final settlement statement (MODULES L): the exit, the service and wage the
 * award is based on, every line with what it was calculated from, overrides with their reason,
 * and the net. Self-contained: the renderer blocks every network request.
 */
export function statementHtml(v: StatementView): string {
  const exit = EXIT_TYPE_LABELS[v.exitType] ?? [v.exitType, v.exitType];
  const lines = v.lines
    .map((l) => {
      const [ar, en] = LINE_LABELS[l.kind] ?? [l.kind, l.kind];
      const override = l.overrideReason
        ? `<div class="note">${label(
            `معدّل من ${esc(l.calculatedAmount)}: ${esc(l.overrideReason)}`,
            `Changed from ${esc(l.calculatedAmount)}: ${esc(l.overrideReason)}`,
          )}</div>`
        : "";
      const desc = l.description ? `<div class="note">${esc(l.description)}</div>` : "";
      const detail =
        l.detailAr || l.detailEn ? `<div class="note">${label(esc(l.detailAr), esc(l.detailEn))}</div>` : "";
      return `<tr><td>${label(ar, en)}${desc}${detail}${override}</td><td class="num">${esc(l.amount)}</td></tr>`;
    })
    .join("");
  const svc = `${v.service.years} / ${v.service.months} / ${v.service.days}`;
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
.note { color: #475569; font-size: 8.5pt; margin-top: 1mm; }
.num { text-align: end; direction: ltr; unicode-bidi: isolate; font-variant-numeric: tabular-nums; white-space: nowrap; }
.net { margin-top: 6mm; border: 2px solid #0f172a; border-radius: 2mm; padding: 3mm; display: flex; justify-content: space-between; align-items: center; font-size: 13pt; font-weight: 700; }
.ltr { direction: ltr; unicode-bidi: isolate; }
.foot { margin-top: 8mm; color: #64748b; font-size: 8pt; }
</style></head><body>
<h1>${label("المخالصة النهائية", "Final settlement statement")}</h1>
<table class="meta">
  <tr><td>${label("المنشأة", "Company")}</td><td>${label(esc(v.companyNameAr), esc(v.companyNameEn))}</td></tr>
  <tr><td>${label("الموظف", "Employee")}</td><td>${label(esc(v.nameAr), esc(v.nameEn))}</td></tr>
  <tr><td>${label("الرقم الوظيفي", "Employee number")}</td><td class="ltr">${esc(v.employeeNumber)}</td></tr>
  <tr><td>${label("تاريخ التعيين", "Hire date")}</td><td class="ltr">${esc(v.hireDate)}</td></tr>
  ${v.noticeGivenOn ? `<tr><td>${label("تاريخ الإشعار", "Notice given on")}</td><td class="ltr">${esc(v.noticeGivenOn)}</td></tr>` : ""}
  <tr><td>${label("آخر يوم عمل", "Last working day")}</td><td class="ltr">${esc(v.lastWorkingDay)}</td></tr>
  <tr><td>${label("سبب انتهاء الخدمة", "Exit type")}</td><td>${label(exit[0], exit[1])}${
    v.art87 ? label("استثناء وفق المادة 87", "Article 87 exception") : ""
  }</td></tr>
  <tr><td>${label("مدة الخدمة (سنوات / أشهر / أيام)", "Service (years / months / days)")}</td><td class="ltr">${esc(svc)} (${esc(v.service.serviceYears)})</td></tr>
  ${
    v.service.excludedDays > 0
      ? `<tr><td>${label("أيام مستبعدة من الخدمة", "Days excluded from service")}</td><td class="ltr">${v.service.excludedDays}</td></tr>`
      : ""
  }
  <tr><td>${label("أجر احتساب المكافأة", "End-of-service wage")}</td><td class="num">${esc(v.eosWage)}</td></tr>
  <tr><td>${label("قواعد نهاية الخدمة", "End-of-service rules")}</td><td>${label(esc(v.ruleSetAr), esc(v.ruleSetEn))}</td></tr>
</table>
<h2>${label("البنود", "Lines")}</h2>
<table class="lines"><thead><tr><th>${label("البند", "Item")}</th><th class="num">${label("المبلغ", "Amount")}</th></tr></thead>
<tbody>${lines}</tbody></table>
<div class="net"><div>${label("صافي المخالصة", "Net final settlement")}</div><div class="num">SAR ${esc(v.total)}</div></div>
<div class="foot ltr">${esc(v.lockedOn)}</div>
</body></html>`;
}
