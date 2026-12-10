import type { NormalShift, Segment } from "./shifts";

/**
 * One attendance day (CALCULATIONS §4.1, §5.1). Pure: the caller resolves the schedule and
 * puts every punch on the work date's clock (minutes since local midnight of the work date).
 *
 * Grace (CALCULATIONS §4.1): in THRESHOLD mode lateness counts in full once it exceeds the
 * grace period; in DEDUCTIBLE mode only the minutes beyond it count. Minutes excused by the
 * grace period count as worked: ATT-03 (08:02–17:05, 60-minute break, grace 10) is 485 worked
 * minutes, not 483.
 */

export type PunchType = "check_in" | "check_out" | "break_start" | "break_end";
export type Punch = { type: PunchType; at: number };

export type GraceMode = "THRESHOLD" | "DEDUCTIBLE";
export type BreakMode = "SCHEDULED" | "PUNCHED";

export type ShiftRules = NormalShift & {
  graceLateMin: number;
  graceEarlyMin: number;
  graceMode: GraceMode;
  /** Workday overtime shorter than this isn't overtime (CALCULATIONS §5.1, preset 30). */
  minOvertimeMin: number;
  /** Time before the shift start counts as worked (and so as overtime). Preset: no. */
  earlyCheckinCounts: boolean;
};

export type DaySchedule =
  { kind: "working"; rules: ShiftRules } | { kind: "rest" } | { kind: "holiday" } | { kind: "unscheduled" };

export type DayInput = {
  schedule: DaySchedule;
  punches: readonly Punch[];
  breakMode: BreakMode;
  /** The day is over (its close time has passed): missing punches now count. */
  closed: boolean;
  /**
   * Approved leave on the date (Phase 10): the whole day, or the minutes of a half day or of
   * hourly leave, taken off what the day expects.
   */
  leave?: { full: boolean; minutes: number } | null;
};

export type DayStatus = "present" | "absent" | "partial" | "incomplete" | "leave" | "holiday" | "rest_day";
export type OvertimeKind = "workday" | "rest_day" | "holiday";

export type DayFlags = {
  /** A check-out with no check-in before it. */
  missingCheckIn?: true;
  /** A check-in never closed by a check-out (after the day closed). */
  missingCheckOut?: true;
  /** Still at work: the day hasn't closed and the last check-in is open. */
  open?: true;
  /** No schedule on this date: time is recorded, nothing is expected. */
  noSchedule?: true;
  /** Segments of a split shift with no check-in at all. */
  missedSegments?: number;
  /** Approved leave covers the day, or these minutes of it. */
  leave?: true;
  leaveMinutes?: number;
};

export type DayResult = {
  /** null: nothing to record yet (a working day that hasn't closed and has no punches). */
  status: DayStatus | null;
  scheduledMinutes: number;
  workedMinutes: number;
  lateMinutes: number;
  earlyMinutes: number;
  shortMinutes: number;
  overtimeCandidateMinutes: number;
  overtimeKind: OvertimeKind | null;
  firstIn: number | null;
  lastOut: number | null;
  flags: DayFlags;
};

/** A day closes this long after its last scheduled minute (or after midnight on a day off). */
export const DAY_CLOSE_AFTER_MINUTES = 240;

type Pair = { start: number; end: number | null };

type Paired = { work: Pair[]; breaks: Pair[]; missingIn: boolean };

const ORDER: Record<PunchType, number> = { check_in: 0, break_end: 1, break_start: 2, check_out: 3 };

/** Check-ins and check-outs into intervals; breaks into their own intervals. */
function pairUp(punches: readonly Punch[]): Paired {
  const sorted = [...punches].sort((a, b) => a.at - b.at || ORDER[a.type] - ORDER[b.type]);
  const work: Pair[] = [];
  const breaks: Pair[] = [];
  let open: Pair | null = null;
  let onBreak: Pair | null = null;
  let missingIn = false;
  for (const p of sorted) {
    switch (p.type) {
      case "check_in":
        if (!open) {
          open = { start: p.at, end: null };
          work.push(open);
        }
        break;
      case "check_out":
        if (onBreak) {
          onBreak.end = p.at;
          onBreak = null;
        }
        if (open) {
          open.end = p.at;
          open = null;
        } else if (work.length > 0) {
          // A second check-out: the later one ends the last interval.
          work[work.length - 1]!.end = p.at;
        } else {
          missingIn = true;
        }
        break;
      case "break_start":
        if (open && !onBreak) {
          onBreak = { start: p.at, end: null };
          breaks.push(onBreak);
        }
        break;
      case "break_end":
        if (onBreak) {
          onBreak.end = p.at;
          onBreak = null;
        }
        break;
    }
  }
  return { work, breaks: breaks.filter((b) => b.end !== null), missingIn };
}

const closedPairs = (pairs: readonly Pair[]) =>
  pairs.filter((p): p is { start: number; end: number } => p.end !== null);
const span = (pairs: readonly Pair[]) => closedPairs(pairs).reduce((sum, p) => sum + Math.max(0, p.end - p.start), 0);

function overlap(a: { start: number; end: number }, b: { start: number; end: number }): number {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

function graceSplit(raw: number, grace: number, mode: GraceMode): { counted: number; excused: number } {
  const counted = mode === "THRESHOLD" ? (raw > grace ? raw : 0) : Math.max(0, raw - grace);
  return { counted, excused: raw - counted };
}

type SegmentResult = {
  pairs: Pair[];
  late: number;
  early: number;
  worked: number;
  open: boolean;
  missingIn: boolean;
  firstIn: number | null;
  lastOut: number | null;
};

function evaluateSegment(seg: Segment, punches: readonly Punch[], rules: ShiftRules): SegmentResult {
  const { work, missingIn } = pairUp(punches);
  if (work.length === 0) {
    return { pairs: [], late: 0, early: 0, worked: 0, open: false, missingIn, firstIn: null, lastOut: null };
  }
  const firstIn = work[0]!.start;
  const last = work[work.length - 1]!;
  const lastOut = last.end;
  const late = graceSplit(Math.max(0, firstIn - seg.start), rules.graceLateMin, rules.graceMode);
  const early =
    lastOut === null
      ? { counted: 0, excused: 0 }
      : graceSplit(Math.max(0, seg.end - lastOut), rules.graceEarlyMin, rules.graceMode);
  // Work starts at the shift start unless early check-in counts (CALCULATIONS §4.1).
  const clipped: Pair[] = work.map((p, i) =>
    i === 0 && !rules.earlyCheckinCounts ? { start: Math.max(p.start, seg.start), end: p.end } : p,
  );
  const worked = span(clipped) + (lastOut === null ? 0 : late.excused + early.excused);
  return {
    pairs: clipped,
    late: late.counted,
    early: early.counted,
    worked,
    open: lastOut === null,
    missingIn,
    firstIn,
    lastOut,
  };
}

/** Punches split between the segments of a split shift, at the midpoints of the gaps. */
function bySegment(segments: readonly Segment[], punches: readonly Punch[]): Punch[][] {
  const out: Punch[][] = segments.map(() => []);
  for (const p of punches) {
    let i = 0;
    while (i < segments.length - 1 && p.at >= (segments[i]!.end + segments[i + 1]!.start) / 2) i++;
    out[i]!.push(p);
  }
  return out;
}

/** Unpaid break minutes to take off the worked time. */
function breakDeduction(rules: ShiftRules, pairs: readonly Pair[], punched: readonly Pair[], mode: BreakMode): number {
  const worked = closedPairs(pairs);
  if (mode === "PUNCHED") {
    const paid = rules.breaks.filter((b) => b.paid).reduce((s, b) => s + b.minutes, 0);
    return Math.max(0, span(punched) - paid);
  }
  let deduction = 0;
  let floating = 0;
  for (const b of rules.breaks) {
    if (b.paid) continue;
    if (b.start === null) floating += b.minutes;
    else {
      const window = { start: b.start, end: b.start + b.minutes };
      deduction += worked.reduce((s, p) => s + overlap(window, p), 0);
    }
  }
  // Time between check-out and check-in is already unworked: a floating break is taken there first.
  const gaps = worked.slice(1).reduce((s, p, i) => s + Math.max(0, p.start - worked[i]!.end), 0);
  if (worked.length > 0) deduction += Math.max(0, floating - gaps);
  return deduction;
}

const EMPTY: Omit<DayResult, "status" | "flags"> = {
  scheduledMinutes: 0,
  workedMinutes: 0,
  lateMinutes: 0,
  earlyMinutes: 0,
  shortMinutes: 0,
  overtimeCandidateMinutes: 0,
  overtimeKind: null,
  firstIn: null,
  lastOut: null,
};

function evaluateWorking(rules: ShiftRules, input: DayInput): DayResult {
  const groups = bySegment(rules.segments, input.punches);
  const results = rules.segments.map((seg, i) => evaluateSegment(seg, groups[i]!, rules));
  const scheduled = rules.scheduledMinutes;
  const withIn = results.filter((r) => r.firstIn !== null);
  const missingIn = results.some((r) => r.missingIn);
  const flags: DayFlags = {};
  if (withIn.length === 0) {
    if (missingIn) {
      return input.closed
        ? { ...EMPTY, status: "incomplete", scheduledMinutes: scheduled, flags: { missingCheckIn: true } }
        : { ...EMPTY, status: null, scheduledMinutes: scheduled, flags: { missingCheckIn: true } };
    }
    // CALCULATIONS §4.1: a scheduled working day with no check-in, no leave and no holiday.
    return input.closed
      ? { ...EMPTY, status: "absent", scheduledMinutes: scheduled, flags }
      : { ...EMPTY, status: null, scheduledMinutes: scheduled, flags };
  }
  const late = withIn.reduce((s, r) => s + r.late, 0);
  const early = withIn.reduce((s, r) => s + r.early, 0);
  const firstIn = withIn[0]!.firstIn;
  const lastOut = withIn.at(-1)!.lastOut;
  const missed = results.length - withIn.length;
  if (missed > 0 && rules.segments.length > 1) flags.missedSegments = missed;
  if (missingIn) flags.missingCheckIn = true;

  const open = results.some((r) => r.open);
  if (open) {
    const done = withIn.reduce((s, r) => s + span(r.pairs), 0);
    if (!input.closed) {
      return {
        ...EMPTY,
        status: late > 0 ? "partial" : "present",
        scheduledMinutes: scheduled,
        workedMinutes: done,
        lateMinutes: late,
        firstIn,
        flags: { ...flags, open: true },
      };
    }
    return {
      ...EMPTY,
      status: "incomplete",
      scheduledMinutes: scheduled,
      lateMinutes: late,
      firstIn,
      flags: { ...flags, missingCheckOut: true },
    };
  }

  const allPairs = withIn.flatMap((r) => r.pairs);
  const punchedBreaks = pairUp(input.punches).breaks;
  const deduction = breakDeduction(rules, allPairs, punchedBreaks, input.breakMode);
  const worked = Math.max(0, withIn.reduce((s, r) => s + r.worked, 0) - deduction);
  const short = Math.max(0, scheduled - worked);
  const extra = worked - scheduled;
  const overtime = extra > 0 && extra >= rules.minOvertimeMin ? extra : 0;
  const status: DayStatus = missingIn && input.closed ? "incomplete" : short > 0 || missed > 0 ? "partial" : "present";
  return {
    status,
    scheduledMinutes: scheduled,
    workedMinutes: worked,
    lateMinutes: late,
    earlyMinutes: early,
    shortMinutes: short,
    overtimeCandidateMinutes: overtime,
    overtimeKind: overtime > 0 ? "workday" : null,
    firstIn,
    lastOut,
    flags,
  };
}

/** A rest day, a holiday or a day without a schedule: time worked is recorded as such. */
function evaluateOff(kind: "rest" | "holiday" | "unscheduled", input: DayInput): DayResult {
  const { work, breaks, missingIn } = pairUp(input.punches);
  const base: DayStatus | null = kind === "rest" ? "rest_day" : kind === "holiday" ? "holiday" : null;
  const flags: DayFlags = kind === "unscheduled" ? { noSchedule: true } : {};
  if (missingIn) flags.missingCheckIn = true;
  if (work.length === 0) {
    const status = missingIn && input.closed ? "incomplete" : base;
    return { ...EMPTY, status: status, flags };
  }
  const firstIn = work[0]!.start;
  const lastOut = work.at(-1)!.end;
  if (lastOut === null) {
    if (!input.closed) {
      return {
        ...EMPTY,
        status: base ?? "present",
        workedMinutes: span(work),
        firstIn,
        flags: { ...flags, open: true },
      };
    }
    return { ...EMPTY, status: "incomplete", firstIn, flags: { ...flags, missingCheckOut: true } };
  }
  const punched = input.breakMode === "PUNCHED" ? span(breaks) : 0;
  const worked = Math.max(0, span(work) - punched);
  // CALCULATIONS §5.1 (2): all time worked on a rest day or a public holiday is overtime.
  const overtimeKind: OvertimeKind | null =
    worked > 0 && kind !== "unscheduled" ? (kind === "rest" ? "rest_day" : "holiday") : null;
  return {
    ...EMPTY,
    status: missingIn && input.closed ? "incomplete" : (base ?? "present"),
    workedMinutes: worked,
    overtimeCandidateMinutes: overtimeKind ? worked : 0,
    overtimeKind,
    firstIn,
    lastOut,
    flags,
  };
}

export function evaluateDay(input: DayInput): DayResult {
  const s = input.schedule;
  const leave = input.leave ?? null;
  if (s.kind === "working") {
    if (leave && (leave.full || leave.minutes >= s.rules.scheduledMinutes)) {
      return { ...EMPTY, status: "leave", scheduledMinutes: s.rules.scheduledMinutes, flags: { leave: true } };
    }
    const result = evaluateWorking(s.rules, input);
    return leave && leave.minutes > 0 ? withPartialLeave(result, s.rules, leave.minutes) : result;
  }
  const result = evaluateOff(s.kind, input);
  // A day with no schedule that leave covers shows as leave (rest days and holidays keep theirs).
  if (leave?.full && s.kind === "unscheduled" && result.workedMinutes === 0 && result.status !== "incomplete") {
    return { ...result, status: "leave", flags: { ...result.flags, leave: true } };
  }
  return result;
}

/**
 * Half-day and hourly leave (Phase 10): the day expects its scheduled minutes less the leave.
 * Lateness and early departure aren't counted, since the leave covers one end of the day; no
 * punches at all once the day closes is short time, not an absence.
 */
function withPartialLeave(r: DayResult, rules: ShiftRules, leaveMinutes: number): DayResult {
  const expected = Math.max(0, rules.scheduledMinutes - leaveMinutes);
  const flags: DayFlags = { ...r.flags, leaveMinutes };
  if (r.status === null) return { ...r, flags };
  if (r.status === "absent") return { ...r, status: "partial", shortMinutes: expected, flags };
  if (r.status === "incomplete" || r.flags.open) return { ...r, lateMinutes: 0, earlyMinutes: 0, flags };
  const short = Math.max(0, expected - r.workedMinutes);
  const extra = r.workedMinutes - expected;
  const overtime = extra > 0 && extra >= rules.minOvertimeMin ? extra : 0;
  return {
    ...r,
    status: short > 0 ? "partial" : "present",
    lateMinutes: 0,
    earlyMinutes: 0,
    shortMinutes: short,
    overtimeCandidateMinutes: overtime,
    overtimeKind: overtime > 0 ? "workday" : null,
    flags,
  };
}

/** Minutes on the work date's clock after which the day is closed. */
export function closeMinute(schedule: DaySchedule): number {
  if (schedule.kind === "working") return schedule.rules.segments.at(-1)!.end + DAY_CLOSE_AFTER_MINUTES;
  return 1_440 + DAY_CLOSE_AFTER_MINUTES;
}

// ---------------------------------------------------------------------------------------
// Which work date a punch belongs to (CALCULATIONS §4.1: a night shift belongs to the date it
// starts). Decided once, when the punch is recorded, and stored with it.
// ---------------------------------------------------------------------------------------

/** The scheduled span of a date on its own clock, or "off" (rest, holiday, no schedule). */
export type DayWindow = { kind: "working"; start: number; end: number } | { kind: "off" };

export function dayWindow(schedule: DaySchedule): DayWindow {
  if (schedule.kind !== "working") return { kind: "off" };
  return { kind: "working", start: schedule.rules.segments[0]!.start, end: schedule.rules.segments.at(-1)!.end };
}

/** How early a check-in may come and still belong to today's shift rather than last night's. */
export const EARLY_CHECKIN_WINDOW_MINUTES = 120;
/** A check-out this soon after midnight still closes a day off's open check-in. */
const OFF_DAY_CARRY_MINUTES = 360;

export function workDateOf(input: {
  type: PunchType;
  /** Minutes since today's local midnight (0–1,439). */
  minutesToday: number;
  previous: DayWindow;
  today: DayWindow;
  /** Yesterday's day has a check-in not yet closed. */
  previousOpen: boolean;
}): "previous" | "today" {
  const { type, minutesToday, previous, today } = input;
  const previousReach =
    previous.kind === "working" ? previous.end - 1_440 + DAY_CLOSE_AFTER_MINUTES : OFF_DAY_CARRY_MINUTES;
  if (type === "check_in") {
    if (previous.kind !== "working" || previous.end <= 1_440 || minutesToday >= previousReach) return "today";
    const todayStarted = today.kind === "working" && minutesToday >= today.start - EARLY_CHECKIN_WINDOW_MINUTES;
    return todayStarted ? "today" : "previous";
  }
  return input.previousOpen && minutesToday < previousReach ? "previous" : "today";
}
