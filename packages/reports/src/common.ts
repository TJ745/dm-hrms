import { Prisma } from "@dmhr/database";
import { type OrgCols, filterSql, orgOf, reachSql } from "./reach";
import type { Column, Label, RunContext } from "./types";

/** SQL fragments and column definitions the report queries share. */

const lang = (c: RunContext) => (c.locale === "ar" ? "ar" : "en");

/** The employee's display name in the report's language. */
export const empName = (c: RunContext, e = "e") =>
  Prisma.raw(`(${e}.first_name_${lang(c)} || ' ' || ${e}.family_name_${lang(c)})`);

/** An organization record's name in the report's language. */
export const nameOf = (c: RunContext, alias: string) => Prisma.raw(`${alias}.name_${lang(c)}`);

/** Company `co`, branch `b` and department `d` of a position alias. */
export const orgJoins = (p = "p") =>
  Prisma.raw(`JOIN company co ON co.tenant_id = ${p}.tenant_id AND co.id = ${p}.company_id
    JOIN branch b ON b.tenant_id = ${p}.tenant_id AND b.id = ${p}.branch_id
    JOIN department d ON d.tenant_id = ${p}.tenant_id AND d.id = ${p}.department_id`);

/** The row is within the report's reach and the organization filter. */
export const inScope = (c: RunContext, o: OrgCols = orgOf("p")) =>
  Prisma.sql`(${reachSql(c.reach, o)} AND ${filterSql(c.filter, o)})`;

/** Whether the row's money may be shown (D78): within report.payroll.view's reach. */
export const moneyVisible = (c: RunContext, o: OrgCols = orgOf("p")) =>
  c.moneyReach ? reachSql(c.moneyReach, o) : Prisma.sql`FALSE`;

/** The employment period covers the date (the exit date is the last day employed). */
export const employedOn = (date: string, ep = "ep") =>
  Prisma.sql`(${Prisma.raw(ep)}.hire_date <= ${date}::date AND (${Prisma.raw(ep)}.exit_date IS NULL OR ${Prisma.raw(ep)}.exit_date >= ${date}::date))`;

/** Final payroll runs (CALCULATIONS §13): locked, paid, and reversed with their reversal runs. */
export const FINAL_RUN = Prisma.sql`r.status IN ('locked', 'paid', 'reversed')`;

/** A payslip line code without the reversal prefix. */
export const baseCode = (l = "l") => Prisma.raw(`regexp_replace(${l}.code, '^REV:', '')`);

/** Money as exact text with two decimals. */
export const money = (expr: Prisma.Sql) => Prisma.sql`(${expr})::numeric(16,2)::text`;

/** 'YYYY-MM' of a date. */
export const ym = (d: string) => d.slice(0, 7);

export const col = (key: string, label: Label, kind: Column["kind"] = "text", extra: Partial<Column> = {}): Column => ({
  key,
  label,
  kind,
  ...extra,
});

export const C = {
  number: col("number", ["الرقم الوظيفي", "Employee number"]),
  name: col("name", ["الاسم", "Name"]),
  company: col("company", ["الشركة", "Company"]),
  branch: col("branch", ["الفرع", "Branch"]),
  department: col("department", ["الإدارة", "Department"]),
  employees: col("employees", ["الموظفون", "Employees"], "int", { total: true }),
  date: col("date", ["التاريخ", "Date"], "date"),
  period: col("period", ["الفترة", "Period"]),
  group: col("group", ["المجموعة", "Group"]),
};

export const GENDER: Record<string, Label> = { male: ["ذكر", "Male"], female: ["أنثى", "Female"] };

export const EXIT_TYPE: Record<string, Label> = {
  resignation: ["استقالة", "Resignation"],
  termination: ["إنهاء من صاحب العمل", "Termination"],
  termination_art80: ["فصل وفق المادة 80", "Dismissal (Article 80)"],
  contract_expiry: ["انتهاء العقد", "Contract expiry"],
  mutual_agreement: ["اتفاق الطرفين", "Mutual agreement"],
  death: ["وفاة", "Death"],
  disability: ["عجز", "Disability"],
  other: ["أخرى", "Other"],
};

export const STATUS: Record<string, Label> = {
  pre_boarding: ["قبل المباشرة", "Pre-boarding"],
  probation: ["تحت التجربة", "On probation"],
  active: ["على رأس العمل", "Active"],
  on_notice: ["في فترة الإشعار", "On notice"],
  exited: ["منتهية خدمته", "Exited"],
};

export const DAY_STATUS: Record<string, Label> = {
  present: ["حاضر", "Present"],
  absent: ["غائب", "Absent"],
  partial: ["حضور جزئي", "Partial"],
  incomplete: ["بصمة ناقصة", "Incomplete"],
  leave: ["إجازة", "Leave"],
  holiday: ["عطلة رسمية", "Holiday"],
  rest_day: ["يوم راحة", "Rest day"],
};

export const REQUEST_STATUS: Record<string, Label> = {
  pending: ["قيد الاعتماد", "Pending"],
  approved: ["معتمد", "Approved"],
  rejected: ["مرفوض", "Rejected"],
  cancelled: ["ملغى", "Cancelled"],
};
