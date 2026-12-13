import { wagesOn } from "@dmhr/attendance";
import { Prisma } from "@dmhr/database";
import Decimal from "decimal.js";
import {
  C,
  DAY_STATUS,
  FINAL_RUN,
  REQUEST_STATUS,
  baseCode,
  col,
  empName,
  employedOn,
  inScope,
  money,
  moneyVisible,
  nameOf,
  orgJoins,
} from "../common";
import { attendanceRate, leaveLiability } from "../formulas";
import { type OrgCols, positionsSql } from "../reach";
import type { ReportDefinition, Row, RunContext } from "../types";

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;

/** An attendance day sits where it was worked: its company and branch, the employee's department. */
const DAY_ORG: OrgCols = {
  company: Prisma.raw("ad.company_id"),
  branch: Prisma.raw("ad.branch_id"),
  department: Prisma.raw("p.department_id"),
};

/** Attendance days in the range and in scope, with the employee `e`, position `p` and names. */
const daysFrom = (c: RunContext, from: string, to: string) => Prisma.sql`
    attendance_day ad
    JOIN employee e ON e.tenant_id = ad.tenant_id AND e.id = ad.employee_id AND e.deleted_at IS NULL
    JOIN (${positionsSql(c.tenantId, to)}) p ON p.employee_id = e.id
    JOIN branch b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
    JOIN department d ON d.tenant_id = p.tenant_id AND d.id = p.department_id
   WHERE ad.tenant_id = ${c.tenantId}::uuid AND ad.work_date BETWEEN ${from}::date AND ${to}::date
     AND ${inScope(c, DAY_ORG)}`;

/** Per-employee totals of a measure over attendance days, for the lateness, early and absence reports. */
function perEmployee(
  code: string,
  title: readonly [string, string],
  measure: { days: Prisma.Sql; minutes: Prisma.Sql | null },
  labels: { days: readonly [string, string]; minutes?: readonly [string, string] },
): ReportDefinition {
  return {
    code,
    area: "attendance",
    permission: "report.attendance.view",
    module: "attendance",
    title,
    period: "range",
    columns: [
      C.number,
      C.name,
      C.branch,
      C.department,
      col("days", labels.days, "int", { total: true }),
      ...(measure.minutes && labels.minutes ? [col("minutes", labels.minutes, "int", { total: true })] : []),
      col("first", ["أول يوم", "First day"], "date"),
      col("last", ["آخر يوم", "Last day"], "date"),
    ],
    run: async (c, p) =>
      (
        await c.tx.$queryRaw<Record<string, unknown>[]>`
        SELECT e.employee_number AS number, ${empName(c)} AS name, ${nameOf(c, "b")} AS branch,
               ${nameOf(c, "d")} AS department, count(*)::int AS days,
               ${measure.minutes ? Prisma.sql`sum(${measure.minutes})::int` : Prisma.sql`NULL::int`} AS minutes,
               min(ad.work_date) AS first, max(ad.work_date) AS last
          FROM ${daysFrom(c, p.from, p.to)} AND ${measure.days}
         GROUP BY e.id, e.employee_number, 2, 3, 4
         ORDER BY days DESC, e.employee_number LIMIT ${c.limit}`
      ).map((r) => {
        const row: Row = { ...(r as Row), first: iso(r.first as Date), last: iso(r.last as Date) };
        if (!measure.minutes) delete row.minutes;
        return row;
      }),
  };
}

/** Approved overtime in the range per employee, with its cost from final payroll runs (D78). */
async function overtime(c: RunContext, from: string, to: string, by: "employee" | "department") {
  const key = by === "employee" ? Prisma.sql`e.id` : Prisma.sql`d.id`;
  const rows = await c.tx.$queryRaw<Record<string, unknown>[]>`
    WITH ot AS (
      SELECT o.employee_id,
             sum(o.approved_minutes) FILTER (WHERE o.kind = 'workday')::int AS workday,
             sum(o.approved_minutes) FILTER (WHERE o.kind <> 'workday')::int AS rest,
             sum(o.approved_minutes) FILTER (WHERE o.compensation = 'pay')::int AS paid,
             sum(o.approved_minutes) FILTER (WHERE o.compensation = 'time_off')::int AS toil
        FROM overtime_record o
       WHERE o.tenant_id = ${c.tenantId}::uuid AND o.status = 'approved'
         AND o.work_date BETWEEN ${from}::date AND ${to}::date
       GROUP BY 1
    ),
    cost AS (
      SELECT pre.employee_id, sum(l.amount) AS amount
        FROM payroll_run r
        JOIN payroll_period pp ON pp.tenant_id = r.tenant_id AND pp.id = r.period_id
        JOIN payroll_run_employee pre ON pre.tenant_id = r.tenant_id AND pre.run_id = r.id AND pre.calc_version = r.calc_version
        JOIN payslip_line l ON l.tenant_id = pre.tenant_id AND l.run_employee_id = pre.id
       WHERE r.tenant_id = ${c.tenantId}::uuid AND ${FINAL_RUN}
         AND pp.end_date BETWEEN ${from}::date AND ${to}::date
         AND ${baseCode()} IN ('OVERTIME', 'OVERTIME_REST')
       GROUP BY 1
    )
    SELECT ${by === "employee" ? Prisma.sql`e.employee_number AS number, ${empName(c)} AS name,` : Prisma.empty}
           ${nameOf(c, "d")} AS department,
           ${by === "department" ? Prisma.sql`count(DISTINCT e.id)::int AS employees,` : Prisma.empty}
           coalesce(sum(ot.workday), 0)::int AS workday, coalesce(sum(ot.rest), 0)::int AS rest,
           coalesce(sum(ot.paid), 0)::int AS paid, coalesce(sum(ot.toil), 0)::int AS toil,
           ${money(Prisma.sql`coalesce(sum(cost.amount) FILTER (WHERE ${moneyVisible(c)}), 0)`)} AS cost,
           bool_and(${moneyVisible(c)}) AS "_money"
      FROM ot
      FULL JOIN cost ON cost.employee_id = ot.employee_id
      JOIN employee e ON e.tenant_id = ${c.tenantId}::uuid AND e.id = coalesce(ot.employee_id, cost.employee_id)
      JOIN (${positionsSql(c.tenantId, to)}) p ON p.employee_id = e.id
      ${orgJoins()}
     WHERE ${inScope(c)}
     GROUP BY ${key}, ${by === "employee" ? Prisma.sql`e.employee_number, 2, 3` : Prisma.sql`1`}
     ORDER BY 1 LIMIT ${c.limit}`;
  return rows.map((r) => {
    const out: Row = {
      ...(r as Row),
      workdayHours: hours(r.workday as number),
      restHours: hours(r.rest as number),
      paidHours: hours(r.paid as number),
      toilHours: hours(r.toil as number),
    };
    for (const k of ["workday", "rest", "paid", "toil"]) delete out[k];
    return out;
  });
}

const OVERTIME_COLUMNS = [
  col("workdayHours", ["ساعات أيام العمل", "Workday hours"], "dec", { total: true }),
  col("restHours", ["ساعات الراحة والعطل", "Rest day and holiday hours"], "dec", { total: true }),
  col("paidHours", ["ساعات مدفوعة", "Paid hours"], "dec", { total: true }),
  col("toilHours", ["ساعات تعويض بإجازة", "Time-off-in-lieu hours"], "dec", { total: true }),
  col("cost", ["التكلفة (ريال)", "Cost (SAR)"], "money", { total: true, money: true }),
];

export const attendanceReports: ReportDefinition[] = [
  {
    code: "attendance.daily",
    area: "attendance",
    permission: "report.attendance.view",
    module: "attendance",
    title: ["الحضور اليومي", "Daily attendance"],
    period: "range",
    columns: [
      C.date,
      C.number,
      C.name,
      C.branch,
      C.department,
      col("status", ["الحالة", "Status"], "text", { values: DAY_STATUS }),
      col("firstIn", ["أول دخول", "First in"]),
      col("lastOut", ["آخر خروج", "Last out"]),
      col("workedHours", ["ساعات العمل", "Hours worked"], "dec", { total: true }),
      col("lateMinutes", ["دقائق التأخير", "Late minutes"], "int", { total: true }),
      col("earlyMinutes", ["دقائق الخروج المبكر", "Early-departure minutes"], "int", { total: true }),
    ],
    run: async (c, p) =>
      (
        await c.tx.$queryRaw<Record<string, unknown>[]>`
        SELECT ad.work_date AS date, e.employee_number AS number, ${empName(c)} AS name, ${nameOf(c, "b")} AS branch,
               ${nameOf(c, "d")} AS department, ad.status::text AS status,
               to_char(ad.first_in AT TIME ZONE 'Asia/Riyadh', 'HH24:MI') AS "firstIn",
               to_char(ad.last_out AT TIME ZONE 'Asia/Riyadh', 'HH24:MI') AS "lastOut",
               ad.worked_minutes AS worked, ad.late_minutes AS "lateMinutes", ad.early_minutes AS "earlyMinutes"
          FROM ${daysFrom(c, p.from, p.to)}
         ORDER BY ad.work_date, e.employee_number LIMIT ${c.limit}`
      ).map((r) => {
        const { worked, ...rest } = r;
        return { ...(rest as Row), date: iso(r.date as Date), workedHours: hours(worked as number) };
      }),
  },
  perEmployee(
    "attendance.lateness",
    ["التأخير", "Lateness"],
    { days: Prisma.sql`ad.late_minutes > 0`, minutes: Prisma.sql`ad.late_minutes` },
    { days: ["أيام التأخير", "Late days"], minutes: ["دقائق التأخير", "Late minutes"] },
  ),
  perEmployee(
    "attendance.earlyDeparture",
    ["الخروج المبكر", "Early departure"],
    { days: Prisma.sql`ad.early_minutes > 0`, minutes: Prisma.sql`ad.early_minutes` },
    { days: ["أيام الخروج المبكر", "Early days"], minutes: ["دقائق الخروج المبكر", "Early minutes"] },
  ),
  perEmployee(
    "attendance.absence",
    ["الغياب", "Absence"],
    { days: Prisma.sql`ad.status = 'absent'`, minutes: null },
    { days: ["أيام الغياب", "Absent days"] },
  ),
  {
    code: "attendance.summary",
    area: "attendance",
    permission: "report.attendance.view",
    module: "attendance",
    title: ["ملخص الحضور لكل موظف", "Attendance summary per employee"],
    period: "range",
    columns: [
      C.number,
      C.name,
      C.branch,
      C.department,
      col("scheduled", ["أيام العمل المجدولة", "Scheduled days"], "int", { total: true }),
      col("present", ["أيام الحضور", "Days present"], "int", { total: true }),
      col("late", ["أيام التأخير", "Late days"], "int", { total: true }),
      col("partial", ["حضور جزئي", "Partial days"], "int", { total: true }),
      col("absent", ["أيام الغياب", "Absent days"], "int", { total: true }),
      col("incomplete", ["بصمة ناقصة", "Incomplete days"], "int", { total: true }),
      col("leave", ["أيام الإجازة", "Leave days"], "int", { total: true }),
      col("holiday", ["العطل الرسمية", "Holidays"], "int", { total: true }),
      col("rate", ["نسبة الحضور %", "Attendance rate %"], "pct"),
    ],
    run: async (c, p) =>
      (
        await c.tx.$queryRaw<Record<string, number | string>[]>`
        SELECT e.employee_number AS number, ${empName(c)} AS name, ${nameOf(c, "b")} AS branch,
               ${nameOf(c, "d")} AS department,
               count(*) FILTER (WHERE ad.status IN ('present', 'partial', 'absent', 'incomplete'))::int AS scheduled,
               count(*) FILTER (WHERE ad.status IN ('present', 'partial'))::int AS present,
               count(*) FILTER (WHERE ad.status IN ('present', 'partial') AND ad.late_minutes > 0)::int AS late,
               count(*) FILTER (WHERE ad.status = 'partial')::int AS partial,
               count(*) FILTER (WHERE ad.status = 'absent')::int AS absent,
               count(*) FILTER (WHERE ad.status = 'incomplete')::int AS incomplete,
               count(*) FILTER (WHERE ad.status = 'leave')::int AS leave,
               count(*) FILTER (WHERE ad.status = 'holiday')::int AS holiday
          FROM ${daysFrom(c, p.from, p.to)}
         GROUP BY e.id, e.employee_number, 2, 3, 4
         ORDER BY e.employee_number LIMIT ${c.limit}`
      ).map((r) => ({ ...r, rate: attendanceRate(r.present as number, r.scheduled as number) })),
  },
  {
    code: "attendance.outOfFence",
    area: "attendance",
    permission: "report.attendance.view",
    module: "attendance",
    title: ["البصمات خارج النطاق", "Out-of-fence punches"],
    period: "range",
    columns: [
      C.date,
      col("time", ["الوقت", "Time"]),
      C.number,
      C.name,
      C.branch,
      C.department,
      col("type", ["النوع", "Type"], "text", {
        values: {
          check_in: ["دخول", "Check-in"],
          check_out: ["خروج", "Check-out"],
          break_start: ["بداية استراحة", "Break start"],
          break_end: ["نهاية استراحة", "Break end"],
        },
      }),
      col("method", ["الطريقة", "Method"], "text", {
        values: {
          gps: ["الموقع", "GPS"],
          qr: ["رمز QR", "QR"],
          web: ["الويب", "Web"],
          manual: ["يدوي", "Manual"],
          correction: ["تصحيح", "Correction"],
        },
      }),
      col("accuracyM", ["الدقة (م)", "Accuracy (m)"], "int"),
      col("review", ["المراجعة", "Review"], "text", {
        values: { pending: ["بانتظار المراجعة", "Pending"], accepted: ["مقبولة", "Accepted"] },
      }),
    ],
    run: async (c, p) =>
      (
        await c.tx.$queryRaw<Record<string, unknown>[]>`
        SELECT ev.work_date AS date, to_char(ev.occurred_at AT TIME ZONE 'Asia/Riyadh', 'HH24:MI') AS time,
               e.employee_number AS number, ${empName(c)} AS name, ${nameOf(c, "b")} AS branch,
               ${nameOf(c, "d")} AS department, ev.type::text AS type, ev.method::text AS method,
               ev.accuracy_m AS "accuracyM", ev.review::text AS review
          FROM attendance_event ev
          JOIN employee e ON e.tenant_id = ev.tenant_id AND e.id = ev.employee_id AND e.deleted_at IS NULL
          JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
          ${orgJoins()}
         WHERE ev.tenant_id = ${c.tenantId}::uuid AND ev.out_of_fence AND ev.voided_at IS NULL
           AND ev.work_date BETWEEN ${p.from}::date AND ${p.to}::date AND ${inScope(c)}
         ORDER BY ev.occurred_at LIMIT ${c.limit}`
      ).map((r) => ({ ...(r as Row), date: iso(r.date as Date) })),
  },
  {
    code: "overtime.byEmployee",
    area: "overtime",
    permission: "report.attendance.view",
    module: "attendance",
    title: ["العمل الإضافي حسب الموظف", "Overtime by employee"],
    period: "range",
    columns: [C.number, C.name, C.department, ...OVERTIME_COLUMNS],
    run: (c, p) => overtime(c, p.from, p.to, "employee"),
  },
  {
    code: "overtime.byDepartment",
    area: "overtime",
    permission: "report.attendance.view",
    module: "attendance",
    title: ["العمل الإضافي حسب الإدارة", "Overtime by department"],
    period: "range",
    columns: [C.department, C.employees, ...OVERTIME_COLUMNS],
    run: (c, p) => overtime(c, p.from, p.to, "department"),
  },
];

/** Leave balances of the leave year in effect on the date, per employee and leave type. */
const balancesOn = (c: RunContext, on: string, annualOnly: boolean) => Prisma.sql`
    SELECT DISTINCT ON (lb.employee_id, lb.leave_type_id) lb.*
      FROM leave_balance lb
      JOIN leave_type lt ON lt.tenant_id = lb.tenant_id AND lt.id = lb.leave_type_id
     WHERE lb.tenant_id = ${c.tenantId}::uuid AND lb.leave_year_start <= ${on}::date AND lt.uses_balance
       ${annualOnly ? Prisma.sql`AND lt.category = 'annual'` : Prisma.empty}
     ORDER BY lb.employee_id, lb.leave_type_id, lb.leave_year_start DESC`;

export const leaveReports: ReportDefinition[] = [
  {
    code: "leave.balances",
    area: "leave",
    permission: "report.leave.view",
    module: "leave",
    title: ["أرصدة الإجازات", "Leave balances"],
    period: "asOf",
    columns: [
      C.number,
      C.name,
      C.branch,
      C.department,
      col("leaveType", ["نوع الإجازة", "Leave type"]),
      col("yearStart", ["بداية سنة الإجازة", "Leave year starts"], "date"),
      col("balance", ["الرصيد", "Balance"], "dec", { total: true }),
      col("pending", ["قيد الاعتماد", "Pending"], "dec", { total: true }),
      col("available", ["المتاح", "Available"], "dec", { total: true }),
    ],
    run: async (c, p) =>
      (
        await c.tx.$queryRaw<Record<string, unknown>[]>`
        SELECT e.employee_number AS number, ${empName(c)} AS name, ${nameOf(c, "b")} AS branch,
               ${nameOf(c, "d")} AS department, ${nameOf(c, "lt")} AS "leaveType", lb.leave_year_start AS "yearStart",
               lb.balance::float8 AS balance, lb.pending::float8 AS pending, (lb.balance - lb.pending)::float8 AS available
          FROM (${balancesOn(c, p.to, false)}) lb
          JOIN leave_type lt ON lt.tenant_id = lb.tenant_id AND lt.id = lb.leave_type_id
          JOIN employee e ON e.tenant_id = lb.tenant_id AND e.id = lb.employee_id AND e.deleted_at IS NULL
          JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
          JOIN employment_period ep ON ep.tenant_id = e.tenant_id AND ep.id = p.period_id
          ${orgJoins()}
         WHERE ${employedOn(p.to)} AND ${inScope(c)}
         ORDER BY e.employee_number, 5 LIMIT ${c.limit}`
      ).map((r) => ({ ...(r as Row), yearStart: iso(r.yearStart as Date) })),
  },
  {
    code: "leave.taken",
    area: "leave",
    permission: "report.leave.view",
    module: "leave",
    title: ["الإجازات المأخوذة حسب النوع", "Leave taken by type"],
    period: "range",
    columns: [
      col("leaveType", ["نوع الإجازة", "Leave type"]),
      C.company,
      col("employees", ["الموظفون", "Employees"], "int", { total: true }),
      col("requests", ["الطلبات", "Requests"], "int", { total: true }),
      col("days", ["الأيام", "Days"], "dec", { total: true }),
    ],
    run: (c, p) => c.tx.$queryRaw`
      SELECT ${nameOf(c, "lt")} AS "leaveType", ${nameOf(c, "co")} AS company,
             count(DISTINCT lr.employee_id)::int AS employees, count(DISTINCT lr.id)::int AS requests,
             sum(ld.amount)::float8 AS days
        FROM leave_request_day ld
        JOIN leave_request lr ON lr.tenant_id = ld.tenant_id AND lr.id = ld.request_id AND lr.status = 'approved'
        JOIN leave_type lt ON lt.tenant_id = lr.tenant_id AND lt.id = lr.leave_type_id
        JOIN employee e ON e.tenant_id = lr.tenant_id AND e.id = lr.employee_id AND e.deleted_at IS NULL
        JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
        ${orgJoins()}
       WHERE ld.tenant_id = ${c.tenantId}::uuid AND ld.date BETWEEN ${p.from}::date AND ${p.to}::date AND ${inScope(c)}
       GROUP BY lt.id, 1, 2 ORDER BY 2, 1 LIMIT ${c.limit}`,
  },
  {
    code: "leave.liability",
    area: "leave",
    permission: "report.leave.view",
    module: "leave",
    title: ["التزام الإجازات", "Leave liability"],
    period: "asOf",
    columns: [
      C.number,
      C.name,
      C.branch,
      C.department,
      col("days", ["الرصيد (أيام)", "Balance (days)"], "dec", { total: true }),
      col("dailyWage", ["الأجر اليومي (ريال)", "Daily wage (SAR)"], "money", { money: true }),
      col("liability", ["الالتزام (ريال)", "Liability (SAR)"], "money", { total: true, money: true }),
    ],
    run: async (c, p) => {
      const rows = await c.tx.$queryRaw<
        {
          employeeId: string;
          number: string;
          name: string;
          branch: string;
          department: string;
          days: string;
          _money: boolean;
        }[]
      >`
        SELECT e.id::text AS "employeeId", e.employee_number AS number, ${empName(c)} AS name,
               ${nameOf(c, "b")} AS branch, ${nameOf(c, "d")} AS department, sum(lb.balance)::text AS days,
               bool_and(${moneyVisible(c)}) AS "_money"
          FROM (${balancesOn(c, p.to, true)}) lb
          JOIN employee e ON e.tenant_id = lb.tenant_id AND e.id = lb.employee_id AND e.deleted_at IS NULL
          JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
          JOIN employment_period ep ON ep.tenant_id = e.tenant_id AND ep.id = p.period_id
          ${orgJoins()}
         WHERE ${employedOn(p.to)} AND ${inScope(c)}
         GROUP BY e.id, e.employee_number, 3, 4, 5
         ORDER BY e.employee_number LIMIT ${c.limit}`;
      const priced = rows.filter((r) => r._money).map((r) => r.employeeId);
      const wages = priced.length > 0 ? await wagesOn(c.tx, c.tenantId, priced, p.to) : new Map();
      return rows.map(({ employeeId, days, ...r }) => {
        const base = wages.get(employeeId)?.encashment as Decimal | undefined;
        const l = base ? leaveLiability(days, base) : null;
        return {
          ...r,
          days: new Decimal(days).toNumber(),
          dailyWage: l?.dailyWage ?? null,
          liability: l?.amount ?? null,
        };
      });
    },
  },
  {
    code: "leave.upcoming",
    area: "leave",
    permission: "report.leave.view",
    module: "leave",
    title: ["الإجازات القادمة", "Upcoming leave"],
    period: "range",
    columns: [
      col("startDate", ["من", "From"], "date"),
      col("endDate", ["إلى", "To"], "date"),
      C.number,
      C.name,
      C.branch,
      C.department,
      col("leaveType", ["نوع الإجازة", "Leave type"]),
      col("days", ["الأيام", "Days"], "dec", { total: true }),
      col("status", ["الحالة", "Status"], "text", { values: REQUEST_STATUS }),
    ],
    run: async (c, p) =>
      (
        await c.tx.$queryRaw<Record<string, unknown>[]>`
        SELECT lr.start_date AS "startDate", lr.end_date AS "endDate", e.employee_number AS number, ${empName(c)} AS name,
               ${nameOf(c, "b")} AS branch, ${nameOf(c, "d")} AS department, ${nameOf(c, "lt")} AS "leaveType",
               lr.amount::float8 AS days, lr.status::text AS status
          FROM leave_request lr
          JOIN leave_type lt ON lt.tenant_id = lr.tenant_id AND lt.id = lr.leave_type_id
          JOIN employee e ON e.tenant_id = lr.tenant_id AND e.id = lr.employee_id AND e.deleted_at IS NULL
          JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
          ${orgJoins()}
         WHERE lr.tenant_id = ${c.tenantId}::uuid AND lr.status IN ('approved', 'pending')
           AND lr.start_date BETWEEN ${p.from}::date AND ${p.to}::date AND ${inScope(c)}
         ORDER BY lr.start_date, e.employee_number LIMIT ${c.limit}`
      ).map((r) => ({ ...(r as Row), startDate: iso(r.startDate as Date), endDate: iso(r.endDate as Date) })),
  },
];
