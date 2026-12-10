import {
  type DaySchedule,
  type ScheduleAssignment,
  type ScheduledDay,
  type ShiftRules,
  addDays,
  localDate,
  normalizeShift,
  resolveDay,
  weekdayOf,
} from "@dmhr/business-logic";
import type { Tx } from "@dmhr/database";
import { type AttendanceSettings, SETTINGS_DEFAULTS, parseSettings } from "@dmhr/validation";

/**
 * What one employee's day looks like before any punch (MODULES G, H): employed or not, where,
 * on which clock, and the schedule with its rules. Loaded for a date range with a fixed number
 * of queries, so the day-close job and a month view cost the same per employee.
 *
 * Every query names the tenant: this runs both in the app (row-level security on) and in the
 * worker (platform role, no row-level security).
 */

/** Business dates of people are Saudi dates (D3); attendance clocks use the branch's zone. */
export const ATTENDANCE_DEFAULT_TZ = "Asia/Riyadh";

export type DayPlan = {
  date: string;
  /** Inside an employment period and before the last working day. */
  employed: boolean;
  companyId: string | null;
  branchId: string | null;
  timeZone: string;
  scheduled: ScheduledDay;
  /** What the calculation sees: a working day with its rules, a day off, or nothing scheduled. */
  schedule: DaySchedule;
  shiftId: string | null;
  shiftVersionId: string | null;
  settings: AttendanceSettings;
  /** A working day of the work calendar (its work week, not a holiday): leave counting falls back on it. */
  calendarWorkday: boolean;
  /** Approved leave on the date (Phase 10): days (1 or 0.5) and hours of hourly leave. */
  leave: { days: number; hours: number } | null;
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (date: string) => new Date(`${date}T00:00:00Z`);

type Segments = { start: string; end: string }[];
type Breaks = { minutes: number; paid: boolean; start: string | null }[];

type Version = {
  id: string;
  shiftId: string;
  effectiveFrom: string;
  type: "fixed" | "night" | "split";
  segments: Segments;
  breaks: Breaks;
  graceLateMin: number | null;
  graceEarlyMin: number | null;
  graceMode: "threshold" | "deductible" | null;
  minOvertimeMin: number | null;
  earlyCheckinCounts: boolean | null;
};

/** The dates from `from` to `to`, both included. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Plans of one employee for every date from `from` to `to` (inclusive). */
export async function planDays(
  tx: Tx,
  tenantId: string,
  employeeId: string,
  from: string,
  to: string,
): Promise<DayPlan[]> {
  return (await planDaysFor(tx, tenantId, [employeeId], from, to)).get(employeeId) ?? [];
}

/** Plans of several employees (a schedule grid, a board) with the same few queries. */
export async function planDaysFor(
  tx: Tx,
  tenantId: string,
  employeeIds: readonly string[],
  from: string,
  to: string,
): Promise<Map<string, DayPlan[]>> {
  if (employeeIds.length === 0) return new Map();
  const employeeId = { in: [...employeeIds] };
  const [periods, records, assignments, overrides, leaveDays] = await Promise.all([
    tx.employmentPeriod.findMany({
      where: { tenantId, employeeId },
      select: { employeeId: true, hireDate: true, exitDate: true, lastWorkingDay: true },
    }),
    tx.employmentRecord.findMany({
      where: { tenantId, employeeId },
      select: { employeeId: true, effectiveFrom: true, companyId: true, branchId: true, workCalendarId: true },
      orderBy: { effectiveFrom: "asc" },
    }),
    tx.scheduleAssignment.findMany({
      where: {
        tenantId,
        employeeId,
        effectiveFrom: { lte: day(to) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: day(from) } }],
      },
      include: { rotation: { select: { days: true } } },
    }),
    tx.scheduleOverride.findMany({
      where: { tenantId, employeeId, date: { gte: day(from), lte: day(to) } },
      select: { employeeId: true, date: true, shiftId: true },
    }),
    tx.leaveRequestDay.findMany({
      where: { tenantId, employeeId, date: { gte: day(from), lte: day(to) }, request: { status: "approved" } },
      select: {
        employeeId: true,
        date: true,
        amount: true,
        request: { select: { leaveType: { select: { unit: true } } } },
      },
    }),
  ]);
  const leaveByKey = new Map<string, { days: number; hours: number }>();
  for (const l of leaveDays) {
    const key = `${l.employeeId}:${iso(l.date)}`;
    const cur = leaveByKey.get(key) ?? { days: 0, hours: 0 };
    if (l.request.leaveType.unit === "hour") cur.hours += Number(l.amount);
    else cur.days += Number(l.amount);
    leaveByKey.set(key, cur);
  }

  const companyIds = [...new Set(records.map((r) => r.companyId))];
  const branchIds = [...new Set(records.map((r) => r.branchId))];
  const [companies, branches, calendars, settingRows] = await Promise.all([
    tx.company.findMany({
      where: { tenantId, id: { in: companyIds } },
      select: { id: true, timezone: true, workWeek: true },
    }),
    tx.branch.findMany({
      where: { tenantId, id: { in: branchIds } },
      select: { id: true, timezone: true, workCalendarId: true },
    }),
    tx.workCalendar.findMany({
      where: { tenantId, companyId: { in: companyIds } },
      select: { id: true, companyId: true, isDefault: true, workWeekOverride: true },
    }),
    tx.companySettingVersion.findMany({
      where: { tenantId, companyId: { in: companyIds }, area: "attendance", effectiveFrom: { lte: day(to) } },
      select: { companyId: true, effectiveFrom: true, settings: true },
      orderBy: { effectiveFrom: "desc" },
    }),
  ]);
  const holidays = await tx.holiday.findMany({
    where: {
      tenantId,
      workCalendarId: { in: calendars.map((c) => c.id) },
      dateFrom: { lte: day(to) },
      dateTo: { gte: day(from) },
    },
    select: { workCalendarId: true, dateFrom: true, dateTo: true },
  });

  const shiftIds = new Set<string>();
  for (const a of assignments) {
    if (a.shiftId) shiftIds.add(a.shiftId);
    for (const id of [...asIds(a.weeklyTemplate), ...asIds(a.rotation?.days)]) if (id) shiftIds.add(id);
  }
  for (const o of overrides) if (o.shiftId) shiftIds.add(o.shiftId);
  const versions = await loadVersions(tx, tenantId, [...shiftIds], to);

  const companyById = new Map(companies.map((c) => [c.id, c]));
  const branchById = new Map(branches.map((b) => [b.id, b]));
  const calendarById = new Map(calendars.map((c) => [c.id, c]));
  const overrideByKey = new Map(overrides.map((o) => [`${o.employeeId}:${iso(o.date)}`, o]));
  const parsedSettings = new Map<string, AttendanceSettings>();
  const scheduleOf = (id: string): ScheduleAssignment[] =>
    assignments
      .filter((a) => a.employeeId === id)
      .map((a) => ({
        layer: a.layer,
        effectiveFrom: iso(a.effectiveFrom),
        effectiveTo: a.effectiveTo ? iso(a.effectiveTo) : null,
        kind: a.kind,
        shiftId: a.shiftId,
        weekly: a.weeklyTemplate ? asIds(a.weeklyTemplate) : null,
        rotation: a.rotation ? asIds(a.rotation.days) : null,
        anchorDate: a.rotationAnchorDate ? iso(a.rotationAnchorDate) : null,
      }));

  const settingsFor = (companyId: string, date: string): AttendanceSettings => {
    const row = settingRows.find((r) => r.companyId === companyId && iso(r.effectiveFrom) <= date);
    if (!row) return SETTINGS_DEFAULTS.attendance;
    const key = `${companyId}:${iso(row.effectiveFrom)}`;
    let parsed = parsedSettings.get(key);
    if (!parsed) {
      parsed = parseSettings("attendance", row.settings);
      parsedSettings.set(key, parsed);
    }
    return parsed;
  };

  const dates = datesBetween(from, to);
  const out = new Map<string, DayPlan[]>();
  for (const id of employeeIds) {
    const own = records.filter((r) => r.employeeId === id);
    const ownPeriods = periods.filter((p) => p.employeeId === id);
    const schedule = scheduleOf(id);
    out.set(
      id,
      dates.map((date) =>
        planOne(
          date,
          positionOn(own, date),
          ownPeriods,
          schedule,
          overrideByKey.get(`${id}:${date}`),
          leaveByKey.get(`${id}:${date}`) ?? null,
        ),
      ),
    );
  }
  return out;

  function planOne(
    date: string,
    record: (typeof records)[number] | null,
    ownPeriods: typeof periods,
    schedule: ScheduleAssignment[],
    override: (typeof overrides)[number] | undefined,
    leave: { days: number; hours: number } | null,
  ): DayPlan {
    const employed = ownPeriods.some((p) => {
      const last = p.lastWorkingDay ?? p.exitDate;
      return iso(p.hireDate) <= date && (last === null || date <= iso(last));
    });
    const company = record ? companyById.get(record.companyId) : undefined;
    const branch = record ? branchById.get(record.branchId) : undefined;
    const settings = record ? settingsFor(record.companyId, date) : SETTINGS_DEFAULTS.attendance;
    const timeZone = branch?.timezone ?? company?.timezone ?? ATTENDANCE_DEFAULT_TZ;
    const calendarId =
      record?.workCalendarId ??
      branch?.workCalendarId ??
      calendars.find((c) => c.companyId === record?.companyId && c.isDefault)?.id ??
      null;
    const calendar = calendarId ? calendarById.get(calendarId) : undefined;
    const workWeek =
      calendar && calendar.workWeekOverride.length > 0 ? calendar.workWeekOverride : (company?.workWeek ?? []);
    const isHoliday =
      calendarId !== null &&
      holidays.some((h) => h.workCalendarId === calendarId && iso(h.dateFrom) <= date && date <= iso(h.dateTo));
    const scheduled = resolveDay(date, {
      assignments: schedule,
      override: override ? { shiftId: override.shiftId } : null,
      isHoliday,
      workWeek,
    });
    const base = {
      date,
      employed,
      companyId: record?.companyId ?? null,
      branchId: record?.branchId ?? null,
      timeZone,
      scheduled,
      settings,
      calendarWorkday: !isHoliday && workWeek.includes(weekdayOf(date)),
      leave,
    };
    if (scheduled.kind === "rest") return { ...base, schedule: { kind: "rest" }, shiftId: null, shiftVersionId: null };
    if (scheduled.kind === "holiday")
      return { ...base, schedule: { kind: "holiday" }, shiftId: null, shiftVersionId: null };
    if (scheduled.kind === "unscheduled")
      return { ...base, schedule: { kind: "unscheduled" }, shiftId: null, shiftVersionId: null };
    const version = versionOn(versions, scheduled.shiftId, date);
    const rules = version ? rulesOf(version, settings) : null;
    // A shift with no version yet on this date has no times: nothing is expected.
    if (!version || !rules)
      return { ...base, schedule: { kind: "unscheduled" }, shiftId: scheduled.shiftId, shiftVersionId: null };
    return { ...base, schedule: { kind: "working", rules }, shiftId: scheduled.shiftId, shiftVersionId: version.id };
  }
}

/** The plan of one date. */
export async function planDay(tx: Tx, tenantId: string, employeeId: string, date: string): Promise<DayPlan> {
  return (await planDays(tx, tenantId, employeeId, date, date))[0]!;
}

/** Today's date for an employee, on the attendance clock of where they work today. */
export async function attendanceToday(tx: Tx, tenantId: string, employeeId: string, now: Date): Promise<string> {
  const saudiToday = localDate(now, ATTENDANCE_DEFAULT_TZ);
  const plan = await planDay(tx, tenantId, employeeId, saudiToday);
  return plan.timeZone === ATTENDANCE_DEFAULT_TZ ? saudiToday : localDate(now, plan.timeZone);
}

/** The employment record that places the employee on a date (as positionsOf in the app). */
function positionOn<R extends { effectiveFrom: Date }>(records: readonly R[], date: string): R | null {
  let started: R | null = null;
  for (const r of records) if (iso(r.effectiveFrom) <= date) started = r;
  return started ?? records[0] ?? null;
}

function asIds(value: unknown): (string | null)[] {
  return Array.isArray(value) ? value.map((v) => (typeof v === "string" ? v : null)) : [];
}

async function loadVersions(tx: Tx, tenantId: string, shiftIds: string[], to: string): Promise<Version[]> {
  if (shiftIds.length === 0) return [];
  const rows = await tx.shiftVersion.findMany({
    where: { tenantId, shiftId: { in: shiftIds }, effectiveFrom: { lte: day(to) } },
    include: { shift: { select: { type: true } } },
    orderBy: { effectiveFrom: "desc" },
  });
  return rows.map((v) => ({
    id: v.id,
    shiftId: v.shiftId,
    effectiveFrom: iso(v.effectiveFrom),
    type: v.shift.type,
    segments: v.segments as Segments,
    breaks: v.breaks as Breaks,
    graceLateMin: v.graceLateMin,
    graceEarlyMin: v.graceEarlyMin,
    graceMode: v.graceMode,
    minOvertimeMin: v.minOvertimeMin,
    earlyCheckinCounts: v.earlyCheckinCounts,
  }));
}

function versionOn(versions: readonly Version[], shiftId: string, date: string): Version | null {
  return versions.find((v) => v.shiftId === shiftId && v.effectiveFrom <= date) ?? null;
}

/** A version's times with its own rules, or else the company's attendance settings. */
function rulesOf(v: Version, s: AttendanceSettings): ShiftRules | null {
  const normal = normalizeShift({ type: v.type, segments: v.segments, breaks: v.breaks });
  if (!normal.ok) return null;
  return {
    ...normal.shift,
    graceLateMin: v.graceLateMin ?? s.graceMinutes,
    graceEarlyMin: v.graceEarlyMin ?? s.graceMinutes,
    graceMode: v.graceMode ? (v.graceMode === "threshold" ? "THRESHOLD" : "DEDUCTIBLE") : s.graceMode,
    minOvertimeMin: v.minOvertimeMin ?? s.overtimeMinimumMinutes,
    earlyCheckinCounts: v.earlyCheckinCounts ?? s.earlyCheckInCountsAsOvertime,
  };
}
