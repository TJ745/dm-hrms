import "server-only";
import { closesAt, planDaysFor } from "@dmhr/attendance";
import { addDays, daysBetween } from "@dmhr/business-logic";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import { audit } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { day, iso, listFilter, may, positionsSql, reportingLine, todayOf } from "../employees/access";
import { departmentSubtree } from "../organization/scope";
import { managedEmployee, readableEmployee, recalculate, selfEmployeeId } from "./access";

/**
 * Attendance read models (MODULES G): the daily board for HR and managers, an employee's days
 * with their punches, and flagged punches waiting for review.
 */

export type BoardStatus =
  "present" | "late" | "partial" | "absent" | "incomplete" | "not_in" | "rest_day" | "holiday" | "unscheduled";

export const BOARD_STATUSES: readonly BoardStatus[] = [
  "present",
  "late",
  "partial",
  "absent",
  "incomplete",
  "not_in",
  "rest_day",
  "holiday",
  "unscheduled",
];

export type BoardRow = {
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  branchId: string | null;
  status: BoardStatus;
  shiftTimes: string | null;
  firstIn: Date | null;
  lastOut: Date | null;
  lateMinutes: number;
  workedMinutes: number;
  open: boolean;
  pendingReview: number;
};

export type Board = {
  date: string;
  counts: Record<BoardStatus, number>;
  rows: BoardRow[];
  total: number;
  hasMore: boolean;
};

export const BOARD_PAGE = 100;
/** The board reads everyone in scope for its counts; beyond this, filter by branch or department. */
const BOARD_MAX = 3_000;

const NAME = Prisma.sql`
  concat_ws(' ', e.first_name_ar, e.father_name_ar, e.grandfather_name_ar, e.family_name_ar) AS "nameAr",
  concat_ws(' ', e.first_name_en, e.father_name_en, e.grandfather_name_en, e.family_name_en) AS "nameEn"`;

type Person = { id: string; employeeNumber: string; nameAr: string; nameEn: string; branchId: string };

/** Employees in the member's attendance reach who are employed on `date`. */
async function peopleOn(
  tx: Tx,
  ctx: TenantContext,
  date: string,
  opts: { companyId?: string; branchId?: string; departmentId?: string; teamOnly?: boolean },
): Promise<Person[]> {
  // The team dashboard (MODULES N) reads the reporting line only, whatever else the member sees.
  const team = opts.teamOnly ? [...(await reportingLine(tx, ctx))] : null;
  const filter = team
    ? team.length > 0
      ? { sql: Prisma.sql`e.id = ANY(${team}::uuid[])` }
      : null
    : await listFilter(tx, ctx, ["attendance.view"], "team.attendance.view");
  if (!filter) return [];
  const depts = opts.departmentId ? await departmentSubtree(tx, ctx.tenantId, [opts.departmentId]) : null;
  return tx.$queryRaw<Person[]>`
    WITH p AS (${positionsSql(ctx.tenantId, date)})
    SELECT e.id::text AS id, e.employee_number AS "employeeNumber", ${NAME}, p.branch_id::text AS "branchId"
      FROM employee e JOIN p ON p.employee_id = e.id
     WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.deleted_at IS NULL AND ${filter.sql}
       AND EXISTS (SELECT 1 FROM employment_period ep
                    WHERE ep.tenant_id = e.tenant_id AND ep.employee_id = e.id AND ep.hire_date <= ${date}::date
                      AND coalesce(ep.last_working_day, ep.exit_date, 'infinity'::date) >= ${date}::date)
       ${opts.companyId ? Prisma.sql`AND p.company_id = ${opts.companyId}::uuid` : Prisma.empty}
       ${opts.branchId ? Prisma.sql`AND p.branch_id = ${opts.branchId}::uuid` : Prisma.empty}
       ${depts ? Prisma.sql`AND p.department_id = ANY(${depts}::uuid[])` : Prisma.empty}
     ORDER BY e.employee_number
     LIMIT ${BOARD_MAX}`;
}

/** The daily board (MODULES G): who is in, late, absent or off on a date. */
export async function attendanceBoard(
  db: DbClient,
  ctx: TenantContext,
  opts: {
    date: string;
    companyId?: string;
    branchId?: string;
    departmentId?: string;
    status?: BoardStatus;
    page: number;
    teamOnly?: boolean;
  },
): Promise<Board> {
  if (!allows(ctx, "attendance.view") && !allows(ctx, "team.attendance.view"))
    requirePermission(ctx, "attendance.view");
  return inTenant(db, ctx, async (tx) => {
    const people = await peopleOn(tx, ctx, opts.date, opts);
    const ids = people.map((p) => p.id);
    const [plans, days, pending] = await Promise.all([
      planDaysFor(tx, ctx.tenantId, ids, opts.date, opts.date),
      tx.attendanceDay.findMany({
        where: { tenantId: ctx.tenantId, employeeId: { in: ids }, workDate: day(opts.date) },
      }),
      tx.attendanceEvent.groupBy({
        by: ["employeeId"],
        where: {
          tenantId: ctx.tenantId,
          employeeId: { in: ids },
          workDate: day(opts.date),
          review: "pending",
          voidedAt: null,
        },
        _count: { _all: true },
      }),
    ]);
    const dayOf = new Map(days.map((d) => [d.employeeId, d]));
    const pendingOf = new Map(pending.map((p) => [p.employeeId, p._count._all]));
    const now = ctx.now();
    const all: BoardRow[] = people.map((p) => {
      const plan = plans.get(p.id)?.[0];
      const d = dayOf.get(p.id);
      const flags = (d?.flags ?? {}) as { open?: boolean };
      const rules = plan?.schedule.kind === "working" ? plan.schedule.rules : null;
      const times = rules ? rules.segments.map((s) => `${clock(s.start)}–${clock(s.end)}`).join(" · ") : null;
      let status: BoardStatus;
      if (d) {
        status = d.status === "present" && d.lateMinutes > 0 ? "late" : (d.status as BoardStatus);
        if (d.status === "leave") status = "absent";
      } else if (plan?.schedule.kind === "working") {
        status = now >= closesAt(plan) ? "absent" : "not_in";
      } else if (plan?.schedule.kind === "rest") status = "rest_day";
      else if (plan?.schedule.kind === "holiday") status = "holiday";
      else status = "unscheduled";
      return {
        employeeId: p.id,
        employeeNumber: p.employeeNumber,
        nameAr: p.nameAr,
        nameEn: p.nameEn,
        branchId: p.branchId,
        status,
        shiftTimes: times,
        firstIn: d?.firstIn ?? null,
        lastOut: d?.lastOut ?? null,
        lateMinutes: d?.lateMinutes ?? 0,
        workedMinutes: d?.workedMinutes ?? 0,
        open: flags.open === true,
        pendingReview: pendingOf.get(p.id) ?? 0,
      };
    });
    const counts = Object.fromEntries(BOARD_STATUSES.map((s) => [s, 0])) as Record<BoardStatus, number>;
    for (const r of all) counts[r.status] += 1;
    const filtered = opts.status ? all.filter((r) => r.status === opts.status) : all;
    const start = (opts.page - 1) * BOARD_PAGE;
    return {
      date: opts.date,
      counts,
      rows: filtered.slice(start, start + BOARD_PAGE),
      total: filtered.length,
      hasMore: filtered.length > start + BOARD_PAGE,
    };
  });
}

const clock = (m: number) => {
  const v = ((m % 1_440) + 1_440) % 1_440;
  return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
};

// --- An employee's days --------------------------------------------------------------------------

export type EventView = {
  id: string;
  type: "check_in" | "check_out" | "break_start" | "break_end";
  at: Date;
  method: "gps" | "qr" | "web" | "manual" | "correction";
  outOfFence: boolean;
  mockLocation: boolean | null;
  review: "pending" | "accepted" | null;
  note: string | null;
  voided: boolean;
  voidReason: string | null;
};

export type DayView = {
  date: string;
  status: string | null;
  scheduledMinutes: number;
  workedMinutes: number;
  lateMinutes: number;
  earlyMinutes: number;
  shortMinutes: number;
  overtimeCandidateMinutes: number;
  firstIn: Date | null;
  lastOut: Date | null;
  flags: Record<string, unknown>;
  closed: boolean;
  locked: boolean;
  events: EventView[];
};

export type EmployeeDays = {
  employeeId: string;
  canManage: boolean;
  canRecalculate: boolean;
  days: DayView[];
};

export const DAYS_MAX_RANGE = 62;

function checkRange(from: string, to: string) {
  if (to < from || daysBetween(from, to) >= DAYS_MAX_RANGE)
    throw new DomainError("VALIDATION", undefined, undefined, { to: ["errors.validation.range"] });
}

async function daysOf(tx: Tx, ctx: TenantContext, employeeId: string, from: string, to: string): Promise<DayView[]> {
  const range = { gte: day(from), lte: day(to) };
  const [days, events] = await Promise.all([
    tx.attendanceDay.findMany({ where: { tenantId: ctx.tenantId, employeeId, workDate: range } }),
    tx.attendanceEvent.findMany({
      where: { tenantId: ctx.tenantId, employeeId, workDate: range },
      orderBy: { occurredAt: "asc" },
    }),
  ]);
  const dayOf = new Map(days.map((d) => [iso(d.workDate), d]));
  const out: DayView[] = [];
  for (let date = to; date >= from; date = addDays(date, -1)) {
    const d = dayOf.get(date);
    const evs = events.filter((e) => iso(e.workDate) === date);
    if (!d && evs.length === 0) continue;
    out.push({
      date,
      status: d?.status ?? null,
      scheduledMinutes: d?.scheduledMinutes ?? 0,
      workedMinutes: d?.workedMinutes ?? 0,
      lateMinutes: d?.lateMinutes ?? 0,
      earlyMinutes: d?.earlyMinutes ?? 0,
      shortMinutes: d?.shortMinutes ?? 0,
      overtimeCandidateMinutes: d?.overtimeCandidateMinutes ?? 0,
      firstIn: d?.firstIn ?? null,
      lastOut: d?.lastOut ?? null,
      flags: (d?.flags ?? {}) as Record<string, unknown>,
      closed: d?.closed ?? false,
      locked: d?.payrollLocked ?? false,
      events: evs.map((e) => ({
        id: e.id,
        type: e.type,
        at: e.occurredAt,
        method: e.method,
        outOfFence: e.outOfFence,
        mockLocation: e.mockLocation,
        review: e.review,
        note: e.note,
        voided: e.voidedAt !== null,
        voidReason: e.voidReason,
      })),
    });
  }
  return out;
}

export async function employeeDays(
  db: DbClient,
  ctx: TenantContext,
  employeeId: string,
  range: { from: string; to: string },
): Promise<EmployeeDays> {
  checkRange(range.from, range.to);
  return inTenant(db, ctx, async (tx) => {
    const { target } = await readableEmployee(tx, ctx, employeeId, "attendance");
    return {
      employeeId,
      canManage: may(ctx, "attendance.manual.create", target),
      canRecalculate: may(ctx, "attendance.recalculate", target),
      days: await daysOf(tx, ctx, employeeId, range.from, range.to),
    };
  });
}

/** The member's own days (self.attendance.view). */
export async function myDays(
  db: DbClient,
  ctx: TenantContext,
  range: { from: string; to: string },
): Promise<DayView[]> {
  checkRange(range.from, range.to);
  const employeeId = selfEmployeeId(ctx, "self.attendance.view");
  return inTenant(db, ctx, (tx) => daysOf(tx, ctx, employeeId, range.from, range.to));
}

/** Today's punches of the member, for the punch card. */
export async function myToday(db: DbClient, ctx: TenantContext) {
  const employeeId = selfEmployeeId(ctx, "self.attendance.view");
  return inTenant(db, ctx, async (tx) => {
    const today = todayOf(ctx);
    const days = await daysOf(tx, ctx, employeeId, addDays(today, -1), today);
    const plans = await planDaysFor(tx, ctx.tenantId, [employeeId], today, today);
    const plan = plans.get(employeeId)?.[0] ?? null;
    return {
      today,
      days,
      settings: plan?.settings ?? null,
      schedule: plan?.schedule ?? null,
    };
  });
}

/** Re-runs the calculation of an employee's days for a range (attendance.recalculate). */
export async function recalculateRange(
  db: DbClient,
  ctx: TenantContext,
  input: { employeeId: string; from: string; to: string },
): Promise<{ days: number }> {
  checkRange(input.from, input.to);
  return inTenant(db, ctx, async (tx) => {
    await managedEmployee(tx, ctx, input.employeeId, "attendance.recalculate");
    const done = await recalculate(tx, ctx, input.employeeId, input.from, input.to);
    await audit(tx, ctx, {
      action: "attendance.recalculate",
      entityType: "employee",
      entityId: input.employeeId,
      changes: { from: input.from, to: input.to, days: done.length },
    });
    return { days: done.filter((d) => !d.locked).length };
  });
}

// --- Flagged punches --------------------------------------------------------------------------

export type ReviewItem = {
  eventId: string;
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  workDate: string;
  type: EventView["type"];
  at: Date;
  method: EventView["method"];
  outOfFence: boolean;
  mockLocation: boolean | null;
};

/** Punches waiting for HR, for employees whose attendance the member may change. */
export async function pendingReviews(db: DbClient, ctx: TenantContext): Promise<ReviewItem[]> {
  requirePermission(ctx, "attendance.manual.create");
  return inTenant(db, ctx, async (tx) => {
    const filter = await listFilter(tx, ctx, ["attendance.manual.create"]);
    if (!filter) return [];
    return tx.$queryRaw<ReviewItem[]>`
      WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))})
      SELECT v.id::text AS "eventId", e.id::text AS "employeeId", e.employee_number AS "employeeNumber", ${NAME},
             to_char(v.work_date, 'YYYY-MM-DD') AS "workDate", v.type::text AS type, v.occurred_at AS at,
             v.method::text AS method, v.out_of_fence AS "outOfFence", v.mock_location AS "mockLocation"
        FROM attendance_event v
        JOIN employee e ON e.tenant_id = v.tenant_id AND e.id = v.employee_id
        JOIN p ON p.employee_id = e.id
       WHERE v.tenant_id = ${ctx.tenantId}::uuid AND v.review = 'pending' AND v.voided_at IS NULL AND ${filter.sql}
       ORDER BY v.occurred_at
       LIMIT 200`;
  });
}
