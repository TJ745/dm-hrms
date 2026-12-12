import type { Tx } from "@dmhr/database";
import type { ModuleCode, PermissionCode } from "@dmhr/permissions";
import { z } from "zod";
import type { Reach } from "./reach";

export type Locale = "ar" | "en";
/** A label in both languages: [Arabic, English]. */
export type Label = readonly [ar: string, en: string];

export const AREAS = [
  "employees",
  "documents",
  "attendance",
  "overtime",
  "leave",
  "payroll",
  "loans",
  "settlements",
  "turnover",
] as const;
export type ReportArea = (typeof AREAS)[number];

export const GROUP_BY = ["company", "branch", "department", "nationality", "grade"] as const;
export type GroupBy = (typeof GROUP_BY)[number];

/** What a column holds, which decides formatting, totals and the Excel number format. */
export type ColumnKind = "text" | "date" | "int" | "dec" | "money" | "pct";

export type Column = {
  key: string;
  label: Label;
  kind: ColumnKind;
  /** Summed in the totals row. */
  total?: boolean;
  /** Shown only with report.payroll.view, and only on rows within its reach (D78). */
  money?: boolean;
  /** Codes stored in the column, shown with these labels. */
  values?: Readonly<Record<string, Label>>;
};

export type Cell = string | number | boolean | null;
/** A report row. `_money` false: the row is outside report.payroll.view's reach (its money is blanked). */
export type Row = Record<string, Cell>;

/** The most rows one report returns, on screen and in an export (D79). */
export const MAX_ROWS = 50_000;
/** The longest date range one report covers. */
export const MAX_RANGE_DAYS = 1_096;

const isoDate = z.iso.date();

export const paramsSchema = z
  .object({
    from: isoDate,
    to: isoDate,
    companyId: z.uuid().optional(),
    branchId: z.uuid().optional(),
    departmentId: z.uuid().optional(),
    groupBy: z.enum(GROUP_BY).optional(),
  })
  .refine((p) => p.from <= p.to, { path: ["to"], message: "range" })
  .refine((p) => (Date.parse(p.to) - Date.parse(p.from)) / 86_400_000 < MAX_RANGE_DAYS, {
    path: ["to"],
    message: "range",
  });
export type ReportParams = z.infer<typeof paramsSchema>;

/** Everything a report query needs. Every query takes the tenant explicitly (RLS also applies). */
export type RunContext = {
  tx: Tx;
  tenantId: string;
  locale: Locale;
  /** Today in Riyadh (D3). */
  today: string;
  /** Where the report's permission reaches (PERMISSIONS §2, "Lists"). */
  reach: Reach;
  /** Where report.payroll.view reaches; null without it (money columns are dropped, D78). */
  moneyReach: Reach | null;
  /** The reach of other permissions a report needs (identity documents, bank details). */
  reachOf: (codes: readonly PermissionCode[]) => Promise<Reach>;
  /** The organization filter, with the department expanded to its sub-departments. */
  filter: { companyId?: string; branchId?: string; departmentIds?: string[] };
  /** Rows to fetch at most: MAX_ROWS + 1, so truncation shows. */
  limit: number;
};

export type ReportDefinition = {
  code: string;
  area: ReportArea;
  permission: PermissionCode;
  /** The module whose data it reads, besides reports. */
  module: ModuleCode;
  title: Label;
  /** "range": from and to. "asOf": a single date (the `to`). "now": no dates. */
  period: "range" | "asOf" | "now";
  groupBy?: readonly GroupBy[];
  columns: readonly Column[];
  run: (c: RunContext, p: ReportParams) => Promise<Row[]>;
};

export type ReportResult = {
  code: string;
  columns: Column[];
  rows: Row[];
  totals: Record<string, Cell> | null;
  truncated: boolean;
};

export const EXPORT_FORMATS = ["xlsx", "pdf"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
/** Files expire 7 days after they are built (D79). */
export const EXPORT_TTL_DAYS = 7;
/** Exports a member may have waiting or building at once. */
export const MAX_PENDING_EXPORTS = 5;

/** A report export request (Server Action `startReportExport`). */
export const exportRequestSchema = z.object({
  code: z.string().regex(/^[a-z]+\.[a-zA-Z]{2,40}$/),
  format: z.enum(EXPORT_FORMATS),
  from: isoDate,
  to: isoDate,
  companyId: z.uuid().optional(),
  branchId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
  groupBy: z.enum(GROUP_BY).optional(),
});
export type ExportRequest = z.infer<typeof exportRequestSchema>;
