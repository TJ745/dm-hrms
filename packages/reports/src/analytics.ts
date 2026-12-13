import { Prisma, type Tx } from "@dmhr/database";
import { type Access, hasPermission } from "@dmhr/permissions";
import Decimal from "decimal.js";
import { FINAL_RUN, employedOn, inScope } from "./common";
import { seesMoney } from "./engine";
import { attendanceRate } from "./formulas";
import { type OrgCols, positionsSql, reachFor, reachSql, reachesNothing } from "./reach";
import type { RunContext } from "./types";

/**
 * The workforce dashboard (MODULES Q, D80): the last 12 months, computed live from the
 * effective-dated records and final payroll runs. Within report.analytics.view's reach; the
 * payroll cost only with report.payroll.view and within its reach too (D78).
 */
export type AnalyticsMonth = {
  month: string;
  headcount: number;
  saudi: number;
  nonSaudi: number;
  saudiPct: number | null;
  attendanceRate: number | null;
  overtimeHours: number | null;
  leaveDays: number | null;
  payrollCost: string | null;
};

export type Analytics = {
  months: AnalyticsMonth[];
  shows: { attendance: boolean; leave: boolean; payroll: boolean };
};

/** The 12 months ending with the month of `today`: [YYYY-MM, first day, last day counted]. */
export function lastTwelveMonths(today: string): { month: string; start: string; end: string }[] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  return Array.from({ length: 12 }, (_, i) => {
    const first = new Date(Date.UTC(y, m - 11 + i, 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
    const start = first.toISOString().slice(0, 10);
    const end = last.toISOString().slice(0, 10);
    return { month: start.slice(0, 7), start, end: end > today ? today : end };
  });
}

const pct = (part: number, whole: number) => (whole === 0 ? null : Math.round((part * 10_000) / whole) / 100);

export async function workforceAnalytics(
  tx: Tx,
  input: { tenantId: string; access: Access; today: string; companyId?: string },
): Promise<Analytics> {
  const { tenantId, access, today } = input;
  const months = lastTwelveMonths(today);
  const shows = {
    attendance: access.enabledModules.has("attendance"),
    leave: access.enabledModules.has("leave"),
    payroll: seesMoney(access),
  };
  const reach = await reachFor(tx, tenantId, access, ["report.analytics.view"]);
  const blank = (m: (typeof months)[number]): AnalyticsMonth => ({
    month: m.month,
    headcount: 0,
    saudi: 0,
    nonSaudi: 0,
    saudiPct: null,
    attendanceRate: null,
    overtimeHours: null,
    leaveDays: null,
    payrollCost: null,
  });
  if (!hasPermission(access, "report.analytics.view") || reachesNothing(reach))
    return { months: months.map(blank), shows };

  const c = { tx, tenantId, reach, filter: { companyId: input.companyId } } as unknown as RunContext;
  const first = months[0]!.start;
  // Payroll periods are whole months: the current month's period counts once it is final.
  const monthEnd = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);
  const out = new Map(months.map((m) => [m.month, blank(m)]));

  for (const m of months) {
    const [hc] = await tx.$queryRaw<{ total: number; saudi: number }[]>`
      SELECT count(*)::int AS total, count(*) FILTER (WHERE e.nationality = 'SA')::int AS saudi
        FROM employee e
        JOIN (${positionsSql(tenantId, m.end)}) p ON p.employee_id = e.id
        JOIN employment_period ep ON ep.tenant_id = e.tenant_id AND ep.id = p.period_id
       WHERE e.tenant_id = ${tenantId}::uuid AND e.deleted_at IS NULL AND ${employedOn(m.end)} AND ${inScope(c)}`;
    const row = out.get(m.month)!;
    row.headcount = hc?.total ?? 0;
    row.saudi = hc?.saudi ?? 0;
    row.nonSaudi = row.headcount - row.saudi;
    row.saudiPct = pct(row.saudi, row.headcount);
  }

  const positions = Prisma.sql`(${positionsSql(tenantId, today)})`;
  if (shows.attendance) {
    const dayOrg: OrgCols = {
      company: Prisma.raw("ad.company_id"),
      branch: Prisma.raw("ad.branch_id"),
      department: Prisma.raw("p.department_id"),
    };
    const att = await tx.$queryRaw<{ month: string; present: number; scheduled: number }[]>`
      SELECT to_char(ad.work_date, 'YYYY-MM') AS month,
             count(*) FILTER (WHERE ad.status IN ('present', 'partial'))::int AS present,
             count(*) FILTER (WHERE ad.status IN ('present', 'partial', 'absent', 'incomplete'))::int AS scheduled
        FROM attendance_day ad
        JOIN ${positions} p ON p.employee_id = ad.employee_id
       WHERE ad.tenant_id = ${tenantId}::uuid AND ad.work_date BETWEEN ${first}::date AND ${today}::date
         AND ${inScope(c, dayOrg)}
       GROUP BY 1`;
    for (const a of att) {
      const row = out.get(a.month);
      if (row) row.attendanceRate = attendanceRate(a.present, a.scheduled);
    }
    const ot = await tx.$queryRaw<{ month: string; minutes: number }[]>`
      SELECT to_char(o.work_date, 'YYYY-MM') AS month, sum(o.approved_minutes)::int AS minutes
        FROM overtime_record o
        JOIN ${positions} p ON p.employee_id = o.employee_id
       WHERE o.tenant_id = ${tenantId}::uuid AND o.status = 'approved'
         AND o.work_date BETWEEN ${first}::date AND ${today}::date AND ${inScope(c)}
       GROUP BY 1`;
    for (const m of months) out.get(m.month)!.overtimeHours = 0;
    for (const o of ot) {
      const row = out.get(o.month);
      if (row) row.overtimeHours = Math.round((o.minutes / 60) * 100) / 100;
    }
  }
  if (shows.leave) {
    const lv = await tx.$queryRaw<{ month: string; days: number }[]>`
      SELECT to_char(ld.date, 'YYYY-MM') AS month, sum(ld.amount)::float8 AS days
        FROM leave_request_day ld
        JOIN leave_request lr ON lr.tenant_id = ld.tenant_id AND lr.id = ld.request_id AND lr.status = 'approved'
        JOIN ${positions} p ON p.employee_id = ld.employee_id
       WHERE ld.tenant_id = ${tenantId}::uuid AND ld.date BETWEEN ${first}::date AND ${today}::date AND ${inScope(c)}
       GROUP BY 1`;
    for (const m of months) out.get(m.month)!.leaveDays = 0;
    for (const l of lv) {
      const row = out.get(l.month);
      if (row) row.leaveDays = l.days;
    }
  }
  if (shows.payroll) {
    const moneyReach = await reachFor(tx, tenantId, access, ["report.payroll.view"]);
    const runOrg: OrgCols = {
      company: Prisma.raw("r.company_id"),
      branch: Prisma.raw("pre.branch_id"),
      department: Prisma.raw("pre.department_id"),
    };
    const pay = await tx.$queryRaw<{ month: string; cost: string }[]>`
      SELECT to_char(pp.end_date, 'YYYY-MM') AS month, sum(pre.gross + pre.employer_cost)::numeric(16,2)::text AS cost
        FROM payroll_run r
        JOIN payroll_period pp ON pp.tenant_id = r.tenant_id AND pp.id = r.period_id
        JOIN payroll_run_employee pre ON pre.tenant_id = r.tenant_id AND pre.run_id = r.id AND pre.calc_version = r.calc_version
       WHERE r.tenant_id = ${tenantId}::uuid AND ${FINAL_RUN}
         AND pp.end_date BETWEEN ${first}::date AND ${monthEnd}::date
         AND ${inScope(c, runOrg)} AND ${reachSql(moneyReach, runOrg)}
       GROUP BY 1`;
    for (const m of months) out.get(m.month)!.payrollCost = "0.00";
    for (const p of pay) {
      const row = out.get(p.month);
      if (row) row.payrollCost = new Decimal(p.cost).toFixed(2);
    }
  }
  return { months: [...out.values()], shows };
}
