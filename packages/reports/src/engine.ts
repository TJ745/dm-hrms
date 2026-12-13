import type { Tx } from "@dmhr/database";
import { type Access, hasPermission, moduleEnabled } from "@dmhr/permissions";
import Decimal from "decimal.js";
import { attendanceReports, leaveReports } from "./catalogue/attendance-leave";
import { documentReports, turnoverReports } from "./catalogue/documents-turnover";
import { employeeReports } from "./catalogue/employees";
import { loanReports, payrollReports, settlementReports } from "./catalogue/payroll-loans";
import { departmentSubtree, reachFor, reachesNothing } from "./reach";
import {
  type Cell,
  type Locale,
  MAX_ROWS,
  type ReportDefinition,
  type ReportParams,
  type ReportResult,
  type Row,
} from "./types";

/** The report catalogue (MODULES Q, v1), in display order. */
export const REPORTS: readonly ReportDefinition[] = [
  ...employeeReports,
  ...documentReports,
  ...attendanceReports,
  ...leaveReports,
  ...payrollReports,
  ...loanReports,
  ...settlementReports,
  ...turnoverReports,
];

const BY_CODE = new Map(REPORTS.map((r) => [r.code, r]));
export const reportByCode = (code: string) => BY_CODE.get(code) ?? null;

/** The report's permission is held and both its module and the data's module are in the plan. */
export function mayRun(access: Access, def: ReportDefinition): boolean {
  if (!hasPermission(access, def.permission)) return false;
  return def.module === "core" || access.enabledModules.has(def.module);
}

export const availableReports = (access: Access) => REPORTS.filter((r) => mayRun(access, r));

/** Whether the member sees money in reports (D78): report.payroll.view with the payroll module. */
export const seesMoney = (access: Access) =>
  hasPermission(access, "report.payroll.view") &&
  moduleEnabled(access, "report.payroll.view") &&
  access.enabledModules.has("payroll");

/**
 * Runs a report as a member: rows limited to the reach of the report's permission and to the
 * organization filter; money columns dropped without report.payroll.view, and blanked on rows
 * outside its reach (D78). The caller has checked mayRun. At most MAX_ROWS rows (D79).
 */
export async function runReport(
  tx: Tx,
  input: {
    tenantId: string;
    access: Access;
    locale: Locale;
    today: string;
    def: ReportDefinition;
    params: ReportParams;
  },
): Promise<ReportResult> {
  const { tenantId, access, def } = input;
  const params = def.period === "now" ? { ...input.params, from: input.today, to: input.today } : input.params;
  const reach = await reachFor(tx, tenantId, access, [def.permission]);
  const money = seesMoney(access);
  const columns = def.columns.filter((c) => money || !c.money);
  if (reachesNothing(reach)) return { code: def.code, columns, rows: [], totals: null, truncated: false };

  const departmentIds = params.departmentId ? await departmentSubtree(tx, tenantId, [params.departmentId]) : undefined;
  const moneyReach = money ? await reachFor(tx, tenantId, access, ["report.payroll.view"]) : null;
  const raw = await def.run(
    {
      tx,
      tenantId,
      locale: input.locale,
      today: input.today,
      reach,
      moneyReach,
      reachOf: (codes) => reachFor(tx, tenantId, access, codes),
      filter: { companyId: params.companyId, branchId: params.branchId, departmentIds },
      limit: MAX_ROWS + 1,
    },
    params,
  );
  const truncated = raw.length > MAX_ROWS;
  const rows = raw.slice(0, MAX_ROWS).map((r) => shape(r, columns));
  return { code: def.code, columns, rows, totals: totalsOf(rows, columns), truncated };
}

/** Keeps the report's columns only; blanks money the member may not see on this row. */
function shape(r: Row, columns: ReportDefinition["columns"]): Row {
  const out: Row = {};
  for (const c of columns) {
    const v = r[c.key] ?? null;
    out[c.key] = c.money && r._money === false ? null : (v as Cell);
  }
  return out;
}

export function totalsOf(rows: Row[], columns: ReportDefinition["columns"]): Record<string, Cell> | null {
  if (!columns.some((c) => c.total)) return null;
  const totals: Record<string, Cell> = {};
  for (const c of columns) {
    if (!c.total) continue;
    const sum = rows.reduce((s, r) => (r[c.key] == null ? s : s.plus(String(r[c.key]))), new Decimal(0));
    totals[c.key] =
      c.kind === "money" ? sum.toFixed(2) : c.kind === "int" ? sum.toNumber() : sum.toDecimalPlaces(2).toNumber();
  }
  return totals;
}

/** A cell as display text in the report's language (enum codes through the column's labels). */
export function displayCell(column: ReportDefinition["columns"][number], v: Cell, locale: Locale): string {
  if (v === null || v === "") return "";
  if (column.values && typeof v === "string") {
    const l = column.values[v];
    if (l) return locale === "ar" ? l[0] : l[1];
  }
  if (column.kind === "money") return new Decimal(String(v)).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (column.kind === "pct") return `${Number(v).toFixed(2)}%`;
  return String(v);
}

export const labelOf = (l: readonly [string, string], locale: Locale) => (locale === "ar" ? l[0] : l[1]);
