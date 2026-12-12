import "server-only";
import { addDays } from "@dmhr/business-logic";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import type { TeamReportQuery } from "@dmhr/validation";
import ExcelJS from "exceljs";
import { audit } from "../../audit";
import { type TenantContext, inTenant, requirePermission, usable } from "../../context";
import { attendanceBoard } from "../attendance/days";
import { day, iso, reportingLine, todayOf } from "../employees/access";
import { safeCell } from "../export";
import { countMyOpenTasks } from "../workflow";

/**
 * The manager portal (MODULES N; D68). A manager's team is their reporting line: direct reports,
 * or every level below them when the company says so. Whatever else the member may see, these
 * pages read the reporting line only, so nobody outside it appears (AC).
 */

const NAME = Prisma.sql`
  concat_ws(' ', e.first_name_ar, e.father_name_ar, e.grandfather_name_ar, e.family_name_ar) AS "nameAr",
  concat_ws(' ', e.first_name_en, e.father_name_en, e.grandfather_name_en, e.family_name_en) AS "nameEn"`;

type Person = { id: string; employeeNumber: string; nameAr: string; nameEn: string };

async function teamOf(tx: Tx, ctx: TenantContext): Promise<Person[]> {
  const ids = [...(await reportingLine(tx, ctx))];
  if (ids.length === 0) return [];
  return tx.$queryRaw<Person[]>`
    SELECT e.id::text AS id, e.employee_number AS "employeeNumber", ${NAME}
      FROM employee e
     WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.id = ANY(${ids}::uuid[]) AND e.deleted_at IS NULL
     ORDER BY e.employee_number`;
}

// --- Dashboard -----------------------------------------------------------------------------------

export type TeamPerson = { employeeId: string; employeeNumber: string; nameAr: string; nameEn: string };

export type TeamDashboard = {
  today: string;
  size: number;
  /** Null when the member can't read the team's attendance (or the module is off). */
  attendance: { present: number; late: number; absent: number; notIn: number; onLeave: number } | null;
  onLeaveToday: (TeamPerson & { typeAr: string; typeEn: string })[];
  pendingApprovals: number;
  upcomingLeave: (TeamPerson & { typeAr: string; typeEn: string; startDate: string; endDate: string })[];
  probationEndings: (TeamPerson & { endDate: string })[];
  documentExpiries: (TeamPerson & { title: string; categoryAr: string; categoryEn: string; expiryDate: string })[];
};

const UPCOMING_LEAVE_DAYS = 14;
const ALERT_DAYS = 30;

export async function teamDashboard(db: DbClient, ctx: TenantContext): Promise<TeamDashboard> {
  requirePermission(ctx, "team.dashboard.view");
  const today = todayOf(ctx);
  const data = await inTenant(db, ctx, async (tx) => {
    const team = await teamOf(tx, ctx);
    const ids = team.map((p) => p.id);
    const person = new Map(team.map((p) => [p.id, p]));
    const who = (id: string): TeamPerson => {
      const p = person.get(id)!;
      return { employeeId: id, employeeNumber: p.employeeNumber, nameAr: p.nameAr, nameEn: p.nameEn };
    };
    const leaveOn = usable(ctx, "team.leave.view");
    const [leaveToday, upcoming, probation, documents] = await Promise.all([
      leaveOn && ids.length > 0
        ? tx.leaveRequestDay.findMany({
            where: {
              tenantId: ctx.tenantId,
              employeeId: { in: ids },
              date: day(today),
              request: { status: "approved" },
            },
            select: {
              employeeId: true,
              request: { select: { leaveType: { select: { nameAr: true, nameEn: true } } } },
            },
          })
        : [],
      leaveOn && ids.length > 0
        ? tx.leaveRequest.findMany({
            where: {
              tenantId: ctx.tenantId,
              employeeId: { in: ids },
              status: "approved",
              startDate: { gt: day(today), lte: day(addDays(today, UPCOMING_LEAVE_DAYS)) },
            },
            orderBy: { startDate: "asc" },
            take: 50,
            select: {
              employeeId: true,
              startDate: true,
              endDate: true,
              leaveType: { select: { nameAr: true, nameEn: true } },
            },
          })
        : [],
      ids.length > 0
        ? tx.employmentPeriod.findMany({
            where: {
              tenantId: ctx.tenantId,
              employeeId: { in: ids },
              exitDate: null,
              probationEndDate: { gte: day(today), lte: day(addDays(today, ALERT_DAYS)) },
            },
            orderBy: { probationEndDate: "asc" },
            select: { employeeId: true, probationEndDate: true },
          })
        : [],
      // Only ordinary documents: identity and confidential ones stay with those allowed to see them.
      ctx.access.enabledModules.has("documents") && ids.length > 0
        ? tx.document.findMany({
            where: {
              tenantId: ctx.tenantId,
              employeeId: { in: ids },
              deletedAt: null,
              category: { sensitivity: "normal" },
              expiryDate: { lte: day(addDays(today, ALERT_DAYS)) },
            },
            orderBy: { expiryDate: "asc" },
            take: 50,
            select: {
              employeeId: true,
              title: true,
              expiryDate: true,
              category: { select: { nameAr: true, nameEn: true } },
            },
          })
        : [],
    ]);
    const firstLeave = new Map<string, { nameAr: string; nameEn: string }>();
    for (const d of leaveToday) if (!firstLeave.has(d.employeeId)) firstLeave.set(d.employeeId, d.request.leaveType);
    return {
      size: team.length,
      onLeaveToday: [...firstLeave].map(([id, t]) => ({ ...who(id), typeAr: t.nameAr, typeEn: t.nameEn })),
      upcomingLeave: upcoming.map((r) => ({
        ...who(r.employeeId),
        typeAr: r.leaveType.nameAr,
        typeEn: r.leaveType.nameEn,
        startDate: iso(r.startDate),
        endDate: iso(r.endDate),
      })),
      probationEndings: probation.map((p) => ({ ...who(p.employeeId), endDate: iso(p.probationEndDate!) })),
      documentExpiries: documents.flatMap((d) =>
        d.employeeId && person.has(d.employeeId)
          ? [
              {
                ...who(d.employeeId),
                title: d.title,
                categoryAr: d.category.nameAr,
                categoryEn: d.category.nameEn,
                expiryDate: iso(d.expiryDate!),
              },
            ]
          : [],
      ),
    };
  });
  const board =
    data.size > 0 && usable(ctx, "team.attendance.view")
      ? await attendanceBoard(db, ctx, { date: today, page: 1, teamOnly: true })
      : null;
  const pendingApprovals = await countMyOpenTasks(db, ctx);
  return {
    today,
    ...data,
    attendance: board
      ? {
          present: board.counts.present + board.counts.partial + board.counts.incomplete + board.counts.late,
          late: board.counts.late,
          absent: board.counts.absent,
          notIn: board.counts.not_in,
          onLeave: data.onLeaveToday.length,
        }
      : usable(ctx, "team.attendance.view")
        ? { present: 0, late: 0, absent: 0, notIn: 0, onLeave: data.onLeaveToday.length }
        : null,
    pendingApprovals,
  };
}

// --- Report (D68) --------------------------------------------------------------------------------

export type TeamReportRow = TeamPerson & {
  daysPresent: number;
  daysLate: number;
  daysAbsent: number;
  overtimeHours: number;
  /** Leave taken in the range by type: days (or hours, for hourly types). */
  leave: Record<string, number>;
};

export type TeamReport = {
  from: string;
  to: string;
  leaveTypes: { id: string; nameAr: string; nameEn: string; unit: string }[];
  rows: TeamReportRow[];
};

/** Per team member, over the range: attendance days, overtime and leave by type. */
export async function teamReport(db: DbClient, ctx: TenantContext, query: TeamReportQuery): Promise<TeamReport> {
  requirePermission(ctx, "team.report.view");
  return inTenant(db, ctx, (tx) => buildReport(tx, ctx, query));
}

async function buildReport(tx: Tx, ctx: TenantContext, query: TeamReportQuery): Promise<TeamReport> {
  const team = await teamOf(tx, ctx);
  const ids = team.map((p) => p.id);
  if (ids.length === 0) return { from: query.from, to: query.to, leaveTypes: [], rows: [] };
  const range = { gte: day(query.from), lte: day(query.to) };
  const [days, overtime, leave] = await Promise.all([
    tx.$queryRaw<{ employeeId: string; present: number; late: number; absent: number }[]>`
      SELECT d.employee_id::text AS "employeeId",
             count(*) FILTER (WHERE d.status IN ('present', 'partial', 'incomplete'))::int AS present,
             count(*) FILTER (WHERE d.late_minutes > 0)::int AS late,
             count(*) FILTER (WHERE d.status = 'absent')::int AS absent
        FROM attendance_day d
       WHERE d.tenant_id = ${ctx.tenantId}::uuid AND d.employee_id = ANY(${ids}::uuid[])
         AND d.work_date BETWEEN ${query.from}::date AND ${query.to}::date
       GROUP BY d.employee_id`,
    tx.overtimeRecord.groupBy({
      by: ["employeeId"],
      where: { tenantId: ctx.tenantId, employeeId: { in: ids }, workDate: range, status: "approved" },
      _sum: { approvedMinutes: true },
    }),
    tx.$queryRaw<{ employeeId: string; typeId: string; amount: string }[]>`
      SELECT d.employee_id::text AS "employeeId", r.leave_type_id::text AS "typeId", sum(d.amount)::text AS amount
        FROM leave_request_day d
        JOIN leave_request r ON r.tenant_id = d.tenant_id AND r.id = d.request_id
       WHERE d.tenant_id = ${ctx.tenantId}::uuid AND d.employee_id = ANY(${ids}::uuid[])
         AND d.date BETWEEN ${query.from}::date AND ${query.to}::date AND r.status = 'approved'
       GROUP BY 1, 2`,
  ]);
  const types = await tx.leaveType.findMany({
    where: { tenantId: ctx.tenantId, id: { in: [...new Set(leave.map((l) => l.typeId))] } },
    select: { id: true, nameAr: true, nameEn: true, unit: true },
    orderBy: { nameEn: "asc" },
  });
  const dayOf = new Map(days.map((d) => [d.employeeId, d]));
  const otOf = new Map(overtime.map((o) => [o.employeeId, o._sum.approvedMinutes ?? 0]));
  const leaveOf = new Map<string, Record<string, number>>();
  for (const l of leave) {
    const m = leaveOf.get(l.employeeId) ?? {};
    m[l.typeId] = Number(Number(l.amount).toFixed(2));
    leaveOf.set(l.employeeId, m);
  }
  return {
    from: query.from,
    to: query.to,
    leaveTypes: types,
    rows: team.map((p) => ({
      employeeId: p.id,
      employeeNumber: p.employeeNumber,
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      daysPresent: dayOf.get(p.id)?.present ?? 0,
      daysLate: dayOf.get(p.id)?.late ?? 0,
      daysAbsent: dayOf.get(p.id)?.absent ?? 0,
      overtimeHours: Number(((otOf.get(p.id) ?? 0) / 60).toFixed(2)),
      leave: leaveOf.get(p.id) ?? {},
    })),
  };
}

/** The report as an Excel workbook; the export is recorded in the audit log. */
export async function teamReportWorkbook(
  db: DbClient,
  ctx: TenantContext,
  query: TeamReportQuery,
  lang: "ar" | "en",
  headers: { number: string; name: string; present: string; late: string; absent: string; overtime: string },
): Promise<{ filename: string; body: Buffer }> {
  requirePermission(ctx, "team.report.view");
  const report = await inTenant(db, ctx, async (tx) => {
    const r = await buildReport(tx, ctx, query);
    await audit(tx, ctx, {
      action: "team.report.export",
      entityType: "tenant",
      entityId: ctx.tenantId,
      changes: { from: query.from, to: query.to, rows: r.rows.length },
    });
    return r;
  });
  const wb = new ExcelJS.Workbook();
  wb.creator = "Dm HR";
  wb.created = ctx.now();
  const ws = wb.addWorksheet("team", { views: [{ rightToLeft: lang === "ar", state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: headers.number, key: "number", width: 14 },
    { header: headers.name, key: "name", width: 32 },
    { header: headers.present, key: "present", width: 12 },
    { header: headers.late, key: "late", width: 12 },
    { header: headers.absent, key: "absent", width: 12 },
    { header: headers.overtime, key: "overtime", width: 14 },
    ...report.leaveTypes.map((t) => ({ header: lang === "ar" ? t.nameAr : t.nameEn, key: t.id, width: 16 })),
  ];
  ws.getRow(1).font = { bold: true };
  for (const r of report.rows) {
    const row: Record<string, unknown> = {
      number: r.employeeNumber,
      name: lang === "ar" ? r.nameAr : r.nameEn,
      present: r.daysPresent,
      late: r.daysLate,
      absent: r.daysAbsent,
      overtime: r.overtimeHours,
    };
    for (const t of report.leaveTypes) row[t.id] = r.leave[t.id] ?? 0;
    ws.addRow(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, safeCell(v)])));
  }
  const body = Buffer.from(await wb.xlsx.writeBuffer());
  return { filename: `${ctx.tenantSlug}-team-${query.from}-${query.to}.xlsx`, body };
}
