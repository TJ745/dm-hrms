import {
  type DayResult,
  type PunchType,
  addDays,
  closeMinute,
  dayWindow,
  evaluateDay,
  instantAt,
  localDate,
  minutesInto,
  workDateOf,
} from "@dmhr/business-logic";
import type { Prisma, Tx } from "@dmhr/database";
import { ATTENDANCE_DEFAULT_TZ, type DayPlan, planDays } from "./plan";

/**
 * Attendance days from punches (CALCULATIONS §4.1, §5.1). A day is recalculated whenever
 * something it depends on changes: a punch, a void, a review, a correction, a schedule
 * change, and once more when its close time passes (the worker), after which missing punches
 * and absences count. A payroll-locked day is never recalculated.
 */

const OVERTIME_KINDS = ["workday", "rest_day", "holiday"] as const;

const day = (date: string) => new Date(`${date}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Punches that count: not voided, and not waiting for review. */
export const COUNTED_EVENTS = {
  voidedAt: null,
  OR: [{ review: null }, { review: "accepted" }],
} satisfies Prisma.AttendanceEventWhereInput;

export type RecalculatedDay = {
  date: string;
  /** null: no day is recorded (nothing expected yet, or not employed). */
  status: DayResult["status"];
  closed: boolean;
  /** Payroll-locked: left as it was. */
  locked: boolean;
  /** Left alone: the close-only pass and the day isn't due. */
  skipped: boolean;
  result: DayResult | null;
};

export type RecalculateInput = {
  tenantId: string;
  employeeId: string;
  from: string;
  to: string;
  now: Date;
  /** The day-close pass: only days whose close time has passed and that aren't closed yet. */
  closeOnly?: boolean;
};

export async function recalculateDays(tx: Tx, input: RecalculateInput): Promise<RecalculatedDay[]> {
  const { tenantId, employeeId, from, to, now } = input;
  const range = { gte: day(from), lte: day(to) };
  const [plans, days, events, overtime] = await Promise.all([
    planDays(tx, tenantId, employeeId, from, to),
    tx.attendanceDay.findMany({ where: { tenantId, employeeId, workDate: range } }),
    tx.attendanceEvent.findMany({
      where: { tenantId, employeeId, workDate: range, ...COUNTED_EVENTS },
      select: { workDate: true, type: true, occurredAt: true },
      orderBy: { occurredAt: "asc" },
    }),
    tx.overtimeRecord.findMany({ where: { tenantId, employeeId, workDate: range } }),
  ]);
  const dayByDate = new Map(days.map((d) => [iso(d.workDate), d]));
  const out: RecalculatedDay[] = [];

  for (const plan of plans) {
    const existing = dayByDate.get(plan.date);
    const closed = now.getTime() >= closesAt(plan).getTime();
    if (existing?.payrollLocked) {
      out.push({
        date: plan.date,
        status: existing.status,
        closed: existing.closed,
        locked: true,
        skipped: false,
        result: null,
      });
      continue;
    }
    if (input.closeOnly && (!closed || existing?.closed)) {
      out.push({
        date: plan.date,
        status: existing?.status ?? null,
        closed,
        locked: false,
        skipped: true,
        result: null,
      });
      continue;
    }
    const punches = events
      .filter((e) => iso(e.workDate) === plan.date)
      .map((e) => ({ type: e.type, at: minutesInto(plan.date, e.occurredAt, plan.timeZone) }));
    const schedule = plan.employed ? plan.schedule : ({ kind: "unscheduled" } as const);
    const result = evaluateDay({
      schedule,
      punches,
      breakMode: plan.settings.breakMode,
      closed,
      leave: plan.employed ? leaveOf(plan, schedule) : null,
    });
    const recorded = result.status !== null && plan.companyId !== null && plan.branchId !== null;

    if (!recorded) {
      if (existing) await tx.attendanceDay.delete({ where: { id: existing.id } });
    } else {
      const data = {
        companyId: plan.companyId!,
        branchId: plan.branchId!,
        shiftVersionId: schedule.kind === "working" ? plan.shiftVersionId : null,
        scheduledMinutes: result.scheduledMinutes,
        workedMinutes: result.workedMinutes,
        lateMinutes: result.lateMinutes,
        earlyMinutes: result.earlyMinutes,
        shortMinutes: result.shortMinutes,
        overtimeCandidateMinutes: result.overtimeCandidateMinutes,
        status: result.status!,
        firstIn: result.firstIn === null ? null : instantAt(plan.date, result.firstIn, plan.timeZone),
        lastOut: result.lastOut === null ? null : instantAt(plan.date, result.lastOut, plan.timeZone),
        flags: result.flags as Prisma.InputJsonValue,
        closed,
        calculatedAt: now,
      };
      if (existing) {
        await tx.attendanceDay.update({ where: { id: existing.id }, data: { ...data, version: { increment: 1 } } });
      } else {
        await tx.attendanceDay.create({ data: { tenantId, employeeId, workDate: day(plan.date), ...data } });
      }
    }
    await syncOvertime(tx, {
      tenantId,
      employeeId,
      plan,
      result: recorded ? result : null,
      records: overtime.filter((o) => iso(o.workDate) === plan.date),
      now,
    });
    out.push({
      date: plan.date,
      status: recorded ? result.status : null,
      closed,
      locked: false,
      skipped: false,
      result,
    });
  }
  return out;
}

/**
 * Approved leave as the day's evaluation sees it (Phase 10): a whole day, or the minutes a half
 * day (half the scheduled minutes) or hourly leave takes off a working day.
 */
function leaveOf(plan: DayPlan, schedule: DayPlan["schedule"]): { full: boolean; minutes: number } | null {
  const leave = plan.leave;
  if (!leave || (leave.days <= 0 && leave.hours <= 0)) return null;
  if (schedule.kind !== "working") return { full: true, minutes: 0 };
  if (leave.days >= 1) return { full: true, minutes: schedule.rules.scheduledMinutes };
  const minutes = Math.round(leave.days * schedule.rules.scheduledMinutes + leave.hours * 60);
  return { full: false, minutes };
}

/** When a day closes: some hours after its last scheduled minute, or after the next midnight. */
export function closesAt(plan: Pick<DayPlan, "date" | "schedule" | "timeZone" | "employed">): Date {
  const schedule = plan.employed ? plan.schedule : ({ kind: "unscheduled" } as const);
  return instantAt(plan.date, closeMinute(schedule), plan.timeZone);
}

type OvertimeRow = Awaited<ReturnType<Tx["overtimeRecord"]["findMany"]>>[number];

/**
 * Overtime records follow the day (CALCULATIONS §5.1): one per kind, created when there is a
 * candidate, its candidate kept current. Approved minutes are the candidate up to the approved
 * limit. With approval switched off, records are approved as they come, with no limit. A
 * pending record nobody has asked about goes away when its candidate does.
 */
async function syncOvertime(
  tx: Tx,
  input: {
    tenantId: string;
    employeeId: string;
    plan: DayPlan;
    result: DayResult | null;
    records: OvertimeRow[];
    now: Date;
  },
) {
  const { tenantId, employeeId, plan, result, records, now } = input;
  const needsApproval = plan.settings.overtimeRequiresApproval;
  for (const kind of OVERTIME_KINDS) {
    const candidate = result && result.overtimeKind === kind ? result.overtimeCandidateMinutes : 0;
    const rec = records.find((r) => r.kind === kind);
    if (!rec) {
      if (candidate === 0) continue;
      await tx.overtimeRecord.create({
        data: {
          tenantId,
          employeeId,
          workDate: day(plan.date),
          kind,
          candidateMinutes: candidate,
          status: needsApproval ? "pending" : "approved",
          approvedMinutes: needsApproval ? 0 : candidate,
          decidedAt: needsApproval ? null : now,
        },
      });
      continue;
    }
    const untouched = rec.status === "pending" && rec.requestedMinutes === null && rec.workflowInstanceId === null;
    if (candidate === 0 && untouched) {
      await tx.overtimeRecord.delete({ where: { id: rec.id } });
      continue;
    }
    const autoApprove = !needsApproval && untouched;
    const status = autoApprove ? "approved" : rec.status;
    const approved =
      status === "approved" ? (rec.limitMinutes === null ? candidate : Math.min(candidate, rec.limitMinutes)) : 0;
    if (rec.candidateMinutes === candidate && rec.approvedMinutes === approved && rec.status === status) continue;
    await tx.overtimeRecord.update({
      where: { id: rec.id },
      data: {
        candidateMinutes: candidate,
        approvedMinutes: approved,
        ...(autoApprove ? { status: "approved" as const, decidedAt: now } : {}),
        version: { increment: 1 },
      },
    });
  }
}

/**
 * The work date of a punch made at `at` (CALCULATIONS §4.1): a night shift's check-out after
 * midnight, or a check-in before last night's shift has ended, belongs to the previous date.
 */
export async function workDateForPunch(
  tx: Tx,
  input: { tenantId: string; employeeId: string; type: PunchType; at: Date },
): Promise<{ workDate: string; plan: DayPlan }> {
  const { tenantId, employeeId, type, at } = input;
  let today = localDate(at, ATTENDANCE_DEFAULT_TZ);
  let plans = await planDays(tx, tenantId, employeeId, addDays(today, -1), today);
  const zoned = localDate(at, plans[1]!.timeZone);
  if (zoned !== today) {
    today = zoned;
    plans = await planDays(tx, tenantId, employeeId, addDays(today, -1), today);
  }
  const [previous, current] = plans as [DayPlan, DayPlan];
  const last = await tx.attendanceEvent.findFirst({
    where: {
      tenantId,
      employeeId,
      workDate: day(previous.date),
      type: { in: ["check_in", "check_out"] },
      ...COUNTED_EVENTS,
    },
    orderBy: { occurredAt: "desc" },
    select: { type: true },
  });
  const which = workDateOf({
    type,
    minutesToday: minutesInto(today, at, current.timeZone),
    previous: dayWindow(previous.employed ? previous.schedule : { kind: "unscheduled" }),
    today: dayWindow(current.employed ? current.schedule : { kind: "unscheduled" }),
    previousOpen: last?.type === "check_in",
  });
  return which === "previous" ? { workDate: previous.date, plan: previous } : { workDate: today, plan: current };
}
