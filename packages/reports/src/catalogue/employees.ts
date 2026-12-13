import { Prisma } from "@dmhr/database";
import { C, EXIT_TYPE, GENDER, STATUS, col, empName, employedOn, inScope, nameOf, orgJoins } from "../common";
import { positionsSql } from "../reach";
import type { GroupBy, Label, ReportDefinition, RunContext } from "../types";

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The group a row falls in, for reports grouped by organization or nationality. */
export function groupSql(c: RunContext, g: GroupBy | undefined): Prisma.Sql {
  switch (g ?? "company") {
    case "branch":
      return Prisma.sql`${nameOf(c, "b")}`;
    case "department":
      return Prisma.sql`${nameOf(c, "d")}`;
    case "nationality":
      return Prisma.sql`e.nationality`;
    case "grade":
      return Prisma.sql`coalesce(${nameOf(c, "g")}, '—')`;
    default:
      return Prisma.sql`${nameOf(c, "co")}`;
  }
}

/** Employees employed on a date, in scope, with their position `p`, period `ep` and org names. */
export const employedFrom = (c: RunContext, on: string, joins: Prisma.Sql = Prisma.empty) => Prisma.sql`
    employee e
    JOIN (${positionsSql(c.tenantId, on)}) p ON p.employee_id = e.id
    JOIN employment_period ep ON ep.tenant_id = e.tenant_id AND ep.id = p.period_id
    ${orgJoins()}
    LEFT JOIN grade g ON g.tenant_id = p.tenant_id AND g.id = p.grade_id
    ${joins}
   WHERE e.tenant_id = ${c.tenantId}::uuid AND e.deleted_at IS NULL
     AND ${employedOn(on)} AND ${inScope(c)}`;

const MOVEMENT: Record<string, Label> = { joined: ["التحاق", "Joined"], left: ["مغادرة", "Left"] };

export const employeeReports: ReportDefinition[] = [
  {
    code: "employees.headcount",
    area: "employees",
    permission: "report.employee.view",
    module: "employees",
    title: ["عدد الموظفين", "Headcount"],
    period: "asOf",
    groupBy: ["company", "branch", "department", "nationality", "grade"],
    columns: [
      C.group,
      col("total", ["الإجمالي", "Total"], "int", { total: true }),
      col("saudi", ["سعوديون", "Saudi"], "int", { total: true }),
      col("nonSaudi", ["غير سعوديين", "Non-Saudi"], "int", { total: true }),
      col("male", ["ذكور", "Male"], "int", { total: true }),
      col("female", ["إناث", "Female"], "int", { total: true }),
    ],
    run: (c, p) => c.tx.$queryRaw`
      SELECT ${groupSql(c, p.groupBy)} AS "group", count(*)::int AS total,
             count(*) FILTER (WHERE e.nationality = 'SA')::int AS saudi,
             count(*) FILTER (WHERE e.nationality <> 'SA')::int AS "nonSaudi",
             count(*) FILTER (WHERE e.gender = 'male')::int AS male,
             count(*) FILTER (WHERE e.gender = 'female')::int AS female
        FROM ${employedFrom(c, p.to)}
       GROUP BY 1 ORDER BY 1 LIMIT ${c.limit}`,
  },
  {
    code: "employees.movements",
    area: "employees",
    permission: "report.employee.view",
    module: "employees",
    title: ["الملتحقون والمغادرون", "Joiners and leavers"],
    period: "range",
    columns: [
      C.date,
      col("movement", ["الحركة", "Movement"], "text", { values: MOVEMENT }),
      C.number,
      C.name,
      C.company,
      C.branch,
      C.department,
      col("exitType", ["نوع انتهاء الخدمة", "Exit type"], "text", { values: EXIT_TYPE }),
      col("exitReason", ["السبب", "Reason"]),
    ],
    run: async (c, p) =>
      (
        await c.tx.$queryRaw<Record<string, unknown>[]>`
        SELECT m.date, m.movement, e.employee_number AS number, ${empName(c)} AS name,
               ${nameOf(c, "co")} AS company, ${nameOf(c, "b")} AS branch, ${nameOf(c, "d")} AS department,
               m.exit_type AS "exitType", m.exit_reason AS "exitReason"
          FROM (
            SELECT ep.employee_id, ep.hire_date AS date, 'joined' AS movement, NULL AS exit_type, NULL AS exit_reason
              FROM employment_period ep
             WHERE ep.tenant_id = ${c.tenantId}::uuid AND ep.hire_date BETWEEN ${p.from}::date AND ${p.to}::date
            UNION ALL
            SELECT ep.employee_id, ep.exit_date, 'left', ep.exit_type::text, ep.exit_reason
              FROM employment_period ep
             WHERE ep.tenant_id = ${c.tenantId}::uuid AND ep.exit_date BETWEEN ${p.from}::date AND ${p.to}::date
          ) m
          JOIN employee e ON e.tenant_id = ${c.tenantId}::uuid AND e.id = m.employee_id AND e.deleted_at IS NULL
          JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
          ${orgJoins()}
         WHERE ${inScope(c)}
         ORDER BY m.date, e.employee_number LIMIT ${c.limit}`
      ).map((r) => ({ ...r, date: iso(r.date as Date) }) as never),
  },
  {
    code: "employees.directory",
    area: "employees",
    permission: "report.employee.view",
    module: "employees",
    title: ["دليل الموظفين", "Employee directory"],
    period: "asOf",
    columns: [
      C.number,
      C.name,
      C.company,
      C.branch,
      C.department,
      col("designation", ["المسمى الوظيفي", "Designation"]),
      col("grade", ["الدرجة", "Grade"]),
      col("nationality", ["الجنسية", "Nationality"]),
      col("gender", ["الجنس", "Gender"], "text", { values: GENDER }),
      col("hireDate", ["تاريخ الالتحاق", "Hire date"], "date"),
      col("status", ["الحالة", "Status"], "text", { values: STATUS }),
      col("workEmail", ["البريد الإلكتروني للعمل", "Work email"]),
      col("mobile", ["الجوال", "Mobile"]),
    ],
    run: async (c, p) =>
      (
        await c.tx.$queryRaw<Record<string, unknown>[]>`
        SELECT e.employee_number AS number, ${empName(c)} AS name, ${nameOf(c, "co")} AS company,
               ${nameOf(c, "b")} AS branch, ${nameOf(c, "d")} AS department, ${nameOf(c, "ds")} AS designation,
               ${nameOf(c, "g")} AS grade, e.nationality, e.gender::text AS gender, ep.hire_date AS "hireDate",
               e.status::text AS status, e.work_email AS "workEmail", e.mobile
          FROM ${employedFrom(c, p.to, Prisma.sql`LEFT JOIN designation ds ON ds.tenant_id = p.tenant_id AND ds.id = p.designation_id`)}
         ORDER BY e.employee_number LIMIT ${c.limit}`
      ).map((r) => ({ ...r, hireDate: iso(r.hireDate as Date) }) as never),
  },
  {
    code: "employees.probation",
    area: "employees",
    permission: "report.employee.view",
    module: "employees",
    title: ["حالة فترة التجربة", "Probation status"],
    period: "range",
    columns: [
      C.number,
      C.name,
      C.branch,
      C.department,
      col("hireDate", ["تاريخ الالتحاق", "Hire date"], "date"),
      col("probationEnd", ["نهاية التجربة", "Probation ends"], "date"),
      col("daysLeft", ["الأيام المتبقية", "Days left"], "int"),
      col("status", ["الحالة", "Status"], "text", { values: STATUS }),
    ],
    run: async (c, p) =>
      (
        await c.tx.$queryRaw<Record<string, unknown>[]>`
        SELECT e.employee_number AS number, ${empName(c)} AS name, ${nameOf(c, "b")} AS branch,
               ${nameOf(c, "d")} AS department, ep.hire_date AS "hireDate", ep.probation_end_date AS "probationEnd",
               e.status::text AS status
          FROM ${employedFrom(c, p.to)}
           AND ep.probation_end_date BETWEEN ${p.from}::date AND ${p.to}::date
         ORDER BY ep.probation_end_date, e.employee_number LIMIT ${c.limit}`
      ).map(
        (r) =>
          ({
            ...r,
            hireDate: iso(r.hireDate as Date),
            probationEnd: iso(r.probationEnd as Date),
            daysLeft: Math.max(0, daysBetween(c.today, iso(r.probationEnd as Date)!)),
          }) as never,
      ),
  },
  {
    code: "employees.contracts",
    area: "employees",
    permission: "report.employee.view",
    module: "employees",
    title: ["العقود المنتهية", "Contract expiry"],
    period: "range",
    columns: [
      C.number,
      C.name,
      C.branch,
      C.department,
      col("type", ["نوع العقد", "Contract type"], "text", {
        values: { fixed_term: ["محدد المدة", "Fixed term"], open_ended: ["غير محدد المدة", "Open-ended"] },
      }),
      col("startDate", ["بداية العقد", "Start"], "date"),
      col("endDate", ["نهاية العقد", "End"], "date"),
      col("daysLeft", ["الأيام المتبقية", "Days left"], "int"),
    ],
    run: async (c, p) =>
      (
        await c.tx.$queryRaw<Record<string, unknown>[]>`
        SELECT e.employee_number AS number, ${empName(c)} AS name, ${nameOf(c, "b")} AS branch,
               ${nameOf(c, "d")} AS department, k.type::text AS type, k.start_date AS "startDate", k.end_date AS "endDate"
          FROM contract k
          JOIN employee e ON e.tenant_id = k.tenant_id AND e.id = k.employee_id AND e.deleted_at IS NULL
          JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
          ${orgJoins()}
         WHERE k.tenant_id = ${c.tenantId}::uuid AND k.status = 'active'
           AND k.end_date BETWEEN ${p.from}::date AND ${p.to}::date AND ${inScope(c)}
         ORDER BY k.end_date, e.employee_number LIMIT ${c.limit}`
      ).map(
        (r) =>
          ({
            ...r,
            startDate: iso(r.startDate as Date),
            endDate: iso(r.endDate as Date),
            daysLeft: daysBetween(c.today, iso(r.endDate as Date)!),
          }) as never,
      ),
  },
  {
    code: "employees.demographics",
    area: "employees",
    permission: "report.employee.view",
    module: "employees",
    title: ["التركيبة السكانية", "Demographics"],
    period: "asOf",
    columns: [
      col("dimension", ["البُعد", "Dimension"], "text", {
        values: {
          gender: ["الجنس", "Gender"],
          nationality: ["الجنسية", "Nationality"],
          age: ["الفئة العمرية", "Age band"],
          marital: ["الحالة الاجتماعية", "Marital status"],
        },
      }),
      col("value", ["القيمة", "Value"], "text", {
        values: {
          ...GENDER,
          saudi: ["سعودي", "Saudi"],
          nonSaudi: ["غير سعودي", "Non-Saudi"],
          single: ["أعزب", "Single"],
          married: ["متزوج", "Married"],
          divorced: ["مطلق", "Divorced"],
          widowed: ["أرمل", "Widowed"],
          unknown: ["غير محدد", "Not recorded"],
          "<25": ["أقل من 25", "Under 25"],
          "25-34": ["25–34", "25–34"],
          "35-44": ["35–44", "35–44"],
          "45-54": ["45–54", "45–54"],
          "55+": ["55 فأكثر", "55 and over"],
        },
      }),
      col("count", ["العدد", "Count"], "int"),
      col("percent", ["النسبة %", "Share %"], "pct"),
    ],
    run: async (c, p) => {
      const people = await c.tx.$queryRaw<
        { gender: string; nationality: string; birthDate: Date | null; marital: string | null }[]
      >`
        SELECT e.gender::text AS gender, e.nationality, e.birth_date AS "birthDate", e.marital_status::text AS marital
          FROM ${employedFrom(c, p.to)}`;
      return demographics(
        people.map((x) => ({ ...x, birthDate: iso(x.birthDate) })),
        p.to,
      );
    },
  },
];

/** Counts per dimension value, with each value's share of the employees (in a fixed order). */
export function demographics(
  people: { gender: string; nationality: string; birthDate: string | null; marital: string | null }[],
  asOf: string,
) {
  const total = people.length;
  const band = (b: string | null) => {
    if (!b) return "unknown";
    let age = Number(asOf.slice(0, 4)) - Number(b.slice(0, 4));
    if (asOf.slice(5) < b.slice(5)) age -= 1;
    return age < 25 ? "<25" : age < 35 ? "25-34" : age < 45 ? "35-44" : age < 55 ? "45-54" : "55+";
  };
  const dims: [string, string[], (x: (typeof people)[number]) => string][] = [
    ["gender", ["male", "female"], (x) => x.gender],
    ["nationality", ["saudi", "nonSaudi"], (x) => (x.nationality === "SA" ? "saudi" : "nonSaudi")],
    ["age", ["<25", "25-34", "35-44", "45-54", "55+", "unknown"], (x) => band(x.birthDate)],
    ["marital", ["single", "married", "divorced", "widowed", "unknown"], (x) => x.marital ?? "unknown"],
  ];
  return dims.flatMap(([dimension, values, of]) =>
    values.map((value) => {
      const count = people.filter((x) => of(x) === value).length;
      return { dimension, value, count, percent: total === 0 ? 0 : Math.round((count * 10_000) / total) / 100 };
    }),
  );
}
