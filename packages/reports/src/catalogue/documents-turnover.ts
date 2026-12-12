import { C, EXIT_TYPE, col, empName, employedOn, inScope, nameOf, orgJoins } from "../common";
import { averageTenure, isVoluntary, retentionRate, tenureYears, turnoverRate } from "../formulas";
import { orgOf, positionsSql, reachSql } from "../reach";
import type { ReportDefinition } from "../types";
import { groupSql } from "./employees";

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

const IDENTITY: Record<string, readonly [string, string]> = {
  national_id: ["الهوية الوطنية", "National ID"],
  iqama: ["الإقامة", "Iqama"],
  passport: ["جواز السفر", "Passport"],
  border_number: ["رقم الحدود", "Border number"],
  visa: ["التأشيرة", "Visa"],
};

export const documentReports: ReportDefinition[] = [
  {
    code: "documents.expiry",
    area: "documents",
    permission: "report.employee.view",
    module: "documents",
    title: ["الوثائق المنتهية والقاربة على الانتهاء", "Expiring and expired documents"],
    period: "range",
    columns: [
      col("expiryDate", ["تاريخ الانتهاء", "Expiry date"], "date"),
      col("state", ["الحالة", "State"], "text", {
        values: { expired: ["منتهية", "Expired"], expiring: ["قاربت على الانتهاء", "Expiring"] },
      }),
      col("daysLeft", ["الأيام المتبقية", "Days left"], "int"),
      C.number,
      C.name,
      C.company,
      C.branch,
      C.department,
      col("document", ["الوثيقة", "Document"]),
    ],
    run: async (c, p) => {
      // Identity and confidential documents only where their own permissions reach (PERMISSIONS §3).
      const [identityDocs, confidentialDocs, identities] = await Promise.all([
        c.reachOf(["document.identity.view"]),
        c.reachOf(["document.confidential.view"]),
        c.reachOf(["employee.identity.view"]),
      ]);
      const o = orgOf("p");
      const rows = await c.tx.$queryRaw<Record<string, unknown>[]>`
        SELECT x.expiry_date AS "expiryDate", e.employee_number AS number, ${empName(c)} AS name,
               ${nameOf(c, "co")} AS company, ${nameOf(c, "b")} AS branch, ${nameOf(c, "d")} AS department,
               x.label AS document, x.identity_type AS "identityType"
          FROM (
            SELECT doc.employee_id, doc.expiry_date, ${nameOf(c, "cat")} || ' — ' || doc.title AS label,
                   cat.sensitivity::text AS sensitivity, NULL AS identity_type
              FROM document doc
              JOIN document_category cat ON cat.tenant_id = doc.tenant_id AND cat.id = doc.category_id
             WHERE doc.tenant_id = ${c.tenantId}::uuid AND doc.deleted_at IS NULL AND doc.owner_type = 'employee'
               AND doc.expiry_date BETWEEN ${p.from}::date AND ${p.to}::date
            UNION ALL
            SELECT i.employee_id, i.expiry_date, NULL, 'record', i.type::text
              FROM employee_identity i
             WHERE i.tenant_id = ${c.tenantId}::uuid AND i.retired_at IS NULL
               AND i.expiry_date BETWEEN ${p.from}::date AND ${p.to}::date
          ) x
          JOIN employee e ON e.tenant_id = ${c.tenantId}::uuid AND e.id = x.employee_id AND e.deleted_at IS NULL
          JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
          ${orgJoins()}
         WHERE e.status <> 'exited' AND ${inScope(c)}
           AND (x.sensitivity = 'normal'
             OR (x.sensitivity = 'identity' AND ${reachSql(identityDocs, o)})
             OR (x.sensitivity = 'confidential' AND ${reachSql(confidentialDocs, o)})
             OR (x.sensitivity = 'record' AND ${reachSql(identities, o)}))
         ORDER BY x.expiry_date, e.employee_number LIMIT ${c.limit}`;
      return rows.map((r) => {
        const expiryDate = iso(r.expiryDate as Date)!;
        const type = r.identityType as string | null;
        return {
          expiryDate,
          state: expiryDate < c.today ? "expired" : "expiring",
          daysLeft: daysBetween(c.today, expiryDate),
          number: r.number as string,
          name: r.name as string,
          company: r.company as string,
          branch: r.branch as string,
          department: r.department as string,
          document: type ? (IDENTITY[type]?.[c.locale === "ar" ? 0 : 1] ?? type) : (r.document as string),
        };
      });
    },
  },
];

type Stint = { employeeId: string; group: string; hire: string; exit: string | null; exitType: string | null };

/** Per group: headcount at the start and end, leavers, retained employees and the D77 rates. */
export function turnoverRows(stints: Stint[], from: string, to: string) {
  const on = (s: Stint, d: string) => s.hire <= d && (s.exit === null || s.exit >= d);
  const groups = new Map<string, Stint[]>();
  for (const s of stints) groups.set(s.group, [...(groups.get(s.group) ?? []), s]);
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([group, list]) => {
      const people = (pred: (s: Stint) => boolean) => new Set(list.filter(pred).map((s) => s.employeeId));
      const atStart = people((s) => on(s, from));
      const atEnd = people((s) => on(s, to));
      const leaving = list.filter((s) => s.exit !== null && s.exit >= from && s.exit <= to);
      const voluntary = leaving.filter((s) => isVoluntary(s.exitType)).length;
      const retained = [...atStart].filter((id) => atEnd.has(id)).length;
      return {
        group,
        headcountStart: atStart.size,
        headcountEnd: atEnd.size,
        leavers: leaving.length,
        voluntary,
        involuntary: leaving.length - voluntary,
        turnoverPct: turnoverRate(leaving.length, atStart.size, atEnd.size),
        retained,
        retentionPct: retentionRate(retained, atStart.size),
      };
    });
}

export const turnoverReports: ReportDefinition[] = [
  {
    code: "turnover.rates",
    area: "turnover",
    permission: "report.turnover.view",
    module: "employees",
    title: ["معدلات الدوران والاحتفاظ", "Turnover and retention"],
    period: "range",
    groupBy: ["company", "branch", "department", "nationality", "grade"],
    columns: [
      C.group,
      col("headcountStart", ["العدد في البداية", "Headcount at start"], "int", { total: true }),
      col("headcountEnd", ["العدد في النهاية", "Headcount at end"], "int", { total: true }),
      col("leavers", ["المغادرون", "Leavers"], "int", { total: true }),
      col("voluntary", ["طوعي", "Voluntary"], "int", { total: true }),
      col("involuntary", ["غير طوعي", "Involuntary"], "int", { total: true }),
      col("turnoverPct", ["معدل الدوران %", "Turnover %"], "pct"),
      col("retained", ["المستمرون", "Retained"], "int", { total: true }),
      col("retentionPct", ["معدل الاحتفاظ %", "Retention %"], "pct"),
    ],
    run: async (c, p) => {
      const stints = await c.tx.$queryRaw<
        { employeeId: string; group: string; hire: Date; exit: Date | null; exitType: string | null }[]
      >`
        SELECT e.id::text AS "employeeId", ${groupSql(c, p.groupBy)} AS "group", ep.hire_date AS hire,
               ep.exit_date AS exit, ep.exit_type::text AS "exitType"
          FROM employment_period ep
          JOIN employee e ON e.tenant_id = ep.tenant_id AND e.id = ep.employee_id AND e.deleted_at IS NULL
          JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
          ${orgJoins()}
          LEFT JOIN grade g ON g.tenant_id = p.tenant_id AND g.id = p.grade_id
         WHERE ep.tenant_id = ${c.tenantId}::uuid AND ep.hire_date <= ${p.to}::date
           AND (ep.exit_date IS NULL OR ep.exit_date >= ${p.from}::date) AND ${inScope(c)}`;
      return turnoverRows(
        stints.map((s) => ({ ...s, hire: iso(s.hire)!, exit: iso(s.exit) })),
        p.from,
        p.to,
      ).slice(0, c.limit);
    },
  },
  {
    code: "turnover.exitReasons",
    area: "turnover",
    permission: "report.turnover.view",
    module: "employees",
    title: ["أسباب انتهاء الخدمة", "Exit reasons"],
    period: "range",
    columns: [
      col("exitType", ["نوع انتهاء الخدمة", "Exit type"], "text", { values: EXIT_TYPE }),
      col("voluntary", ["طوعي", "Voluntary"], "text", { values: { yes: ["نعم", "Yes"], no: ["لا", "No"] } }),
      col("reason", ["السبب", "Reason"]),
      col("leavers", ["المغادرون", "Leavers"], "int", { total: true }),
      col("percent", ["النسبة %", "Share %"], "pct"),
    ],
    run: async (c, p) => {
      const rows = await c.tx.$queryRaw<{ exitType: string | null; reason: string | null; leavers: number }[]>`
        SELECT ep.exit_type::text AS "exitType", nullif(trim(ep.exit_reason), '') AS reason, count(*)::int AS leavers
          FROM employment_period ep
          JOIN employee e ON e.tenant_id = ep.tenant_id AND e.id = ep.employee_id AND e.deleted_at IS NULL
          JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
         WHERE ep.tenant_id = ${c.tenantId}::uuid AND ep.exit_date BETWEEN ${p.from}::date AND ${p.to}::date
           AND ${inScope(c)}
         GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2 LIMIT ${c.limit}`;
      const total = rows.reduce((s, r) => s + r.leavers, 0);
      return rows.map((r) => ({
        exitType: r.exitType ?? "other",
        voluntary: isVoluntary(r.exitType) ? "yes" : "no",
        reason: r.reason,
        leavers: r.leavers,
        percent: total === 0 ? 0 : Math.round((r.leavers * 10_000) / total) / 100,
      }));
    },
  },
  {
    code: "turnover.tenure",
    area: "turnover",
    permission: "report.turnover.view",
    module: "employees",
    title: ["متوسط مدة الخدمة", "Average tenure"],
    period: "asOf",
    groupBy: ["company", "branch", "department", "nationality", "grade"],
    columns: [
      C.group,
      col("employees", ["الموظفون", "Employees"], "int", { total: true }),
      col("averageYears", ["متوسط سنوات الخدمة", "Average years"], "dec"),
      col("under1", ["أقل من سنة", "Under 1 year"], "int", { total: true }),
      col("y1to3", ["1–3 سنوات", "1–3 years"], "int", { total: true }),
      col("y3to5", ["3–5 سنوات", "3–5 years"], "int", { total: true }),
      col("y5to10", ["5–10 سنوات", "5–10 years"], "int", { total: true }),
      col("over10", ["10 سنوات فأكثر", "10 years and over"], "int", { total: true }),
    ],
    run: async (c, p) => {
      const people = await c.tx.$queryRaw<{ group: string; hire: Date }[]>`
        SELECT ${groupSql(c, p.groupBy)} AS "group", ep.hire_date AS hire
          FROM employee e
          JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
          JOIN employment_period ep ON ep.tenant_id = e.tenant_id AND ep.id = p.period_id
          ${orgJoins()}
          LEFT JOIN grade g ON g.tenant_id = p.tenant_id AND g.id = p.grade_id
         WHERE e.tenant_id = ${c.tenantId}::uuid AND e.deleted_at IS NULL AND ${employedOn(p.to)} AND ${inScope(c)}`;
      const groups = new Map<string, number[]>();
      for (const x of people) {
        const y = tenureYears(iso(x.hire)!, p.to);
        groups.set(x.group, [...(groups.get(x.group) ?? []), y]);
      }
      return [...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, c.limit)
        .map(([group, years]) => ({
          group,
          employees: years.length,
          averageYears: averageTenure(years),
          under1: years.filter((y) => y < 1).length,
          y1to3: years.filter((y) => y >= 1 && y < 3).length,
          y3to5: years.filter((y) => y >= 3 && y < 5).length,
          y5to10: years.filter((y) => y >= 5 && y < 10).length,
          over10: years.filter((y) => y >= 10).length,
        }));
    },
  },
];

