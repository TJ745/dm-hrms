import { describe, expect, it } from "vitest";
import {
  type DayInput,
  type Punch,
  type ScheduleAssignment,
  type ShiftDefinition,
  type ShiftRules,
  checkFences,
  closeMinute,
  dayWindow,
  evaluateDay,
  minutesInto,
  normalizeShift,
  parseClock,
  ramadanEstimate,
  resolveDay,
  workDateOf,
  zonedMidnight,
} from "../src";

const TZ = "Asia/Riyadh";

function rules(def: ShiftDefinition, over: Partial<ShiftRules> = {}): ShiftRules {
  const n = normalizeShift(def);
  if (!n.ok) throw new Error(n.error);
  return {
    ...n.shift,
    graceLateMin: 10,
    graceEarlyMin: 10,
    graceMode: "THRESHOLD",
    minOvertimeMin: 30,
    earlyCheckinCounts: false,
    ...over,
  };
}

/** A clock time on the work date; `+1` for the next morning. */
const at = (hhmm: string, nextDay = false) => parseClock(hhmm) + (nextDay ? 1_440 : 0);
const punch = (type: Punch["type"], hhmm: string, nextDay = false): Punch => ({ type, at: at(hhmm, nextDay) });
const inOut = (from: string, to: string, toNextDay = false): Punch[] => [
  punch("check_in", from),
  punch("check_out", to, toNextDay),
];

function working(r: ShiftRules, punches: Punch[], over: Partial<DayInput> = {}) {
  return evaluateDay({
    schedule: { kind: "working", rules: r },
    punches,
    breakMode: "SCHEDULED",
    closed: true,
    ...over,
  });
}

const DAY_SHIFT: ShiftDefinition = {
  type: "fixed",
  segments: [{ start: "08:00", end: "17:00" }],
  breaks: [{ minutes: 60, paid: false, start: null }],
};
const NIGHT_SHIFT: ShiftDefinition = {
  type: "night",
  segments: [{ start: "22:00", end: "06:30" }],
  breaks: [{ minutes: 30, paid: false, start: null }],
};

describe("golden cases (CALCULATIONS §4.1)", () => {
  it("ATT-01: late arrival and early departure", () => {
    const r = rules(DAY_SHIFT);
    expect(r.scheduledMinutes).toBe(480);
    const day = working(r, inOut("08:25", "16:40"));
    expect(day).toMatchObject({
      lateMinutes: 25,
      earlyMinutes: 20,
      workedMinutes: 435,
      shortMinutes: 45,
      overtimeCandidateMinutes: 0,
      status: "partial",
    });
    // In DEDUCTIBLE mode only the minutes beyond the grace period count.
    expect(working(rules(DAY_SHIFT, { graceMode: "DEDUCTIBLE" }), inOut("08:25", "16:40")).lateMinutes).toBe(15);
  });

  it("ATT-02: night shift with overtime, on the date it starts", () => {
    const r = rules(NIGHT_SHIFT);
    expect(r.scheduledMinutes).toBe(480);
    // Check-in 2026-03-10 21:55, check-out 2026-03-11 07:10, Riyadh time.
    const checkIn = new Date("2026-03-10T18:55:00Z");
    const checkOut = new Date("2026-03-11T04:10:00Z");
    const window = dayWindow({ kind: "working", rules: r });
    expect(
      workDateOf({
        type: "check_in",
        minutesToday: minutesInto("2026-03-10", checkIn, TZ),
        previous: window,
        today: window,
        previousOpen: false,
      }),
    ).toBe("today");
    expect(
      workDateOf({
        type: "check_out",
        minutesToday: minutesInto("2026-03-11", checkOut, TZ),
        previous: window,
        today: window,
        previousOpen: true,
      }),
    ).toBe("previous");
    const punches: Punch[] = [
      { type: "check_in", at: minutesInto("2026-03-10", checkIn, TZ) },
      { type: "check_out", at: minutesInto("2026-03-10", checkOut, TZ) },
    ];
    expect(working(r, punches)).toMatchObject({
      workedMinutes: 520,
      overtimeCandidateMinutes: 40,
      overtimeKind: "workday",
      lateMinutes: 0,
      earlyMinutes: 0,
      status: "present",
    });
  });

  it("ATT-03: absence, then a correction recalculates the day", () => {
    const r = rules(DAY_SHIFT);
    expect(working(r, [])).toMatchObject({ status: "absent", workedMinutes: 0, overtimeCandidateMinutes: 0 });
    expect(working(r, inOut("08:02", "17:05"))).toMatchObject({
      lateMinutes: 0,
      workedMinutes: 485,
      overtimeCandidateMinutes: 0,
      status: "present",
    });
  });
});

describe("shift acceptance criteria (MODULES H)", () => {
  it("AC1: a 4-on-4-off rotation from 2026-03-01 gives the right days on any date", () => {
    const rotation: ScheduleAssignment = {
      layer: "base",
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      kind: "rotation",
      shiftId: null,
      weekly: null,
      rotation: ["S", "S", "S", "S", null, null, null, null],
      anchorDate: "2026-03-01",
    };
    const kindOn = (date: string) =>
      resolveDay(date, { assignments: [rotation], override: null, isHoliday: false, workWeek: [0, 1, 2, 3, 4] }).kind;
    expect(["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04"].map(kindOn)).toEqual([
      "shift",
      "shift",
      "shift",
      "shift",
    ]);
    expect(["2026-03-05", "2026-03-06", "2026-03-07", "2026-03-08"].map(kindOn)).toEqual([
      "rest",
      "rest",
      "rest",
      "rest",
    ]);
    // 31 days on: index 7 (rest); 32 days on: index 0 again. Before the anchor it runs backwards.
    expect(kindOn("2026-04-01")).toBe("rest");
    expect(kindOn("2026-04-02")).toBe("shift");
    expect(kindOn("2027-03-01")).toBe(kindOn("2026-03-05")); // 365 days ≡ 5 (mod 8)
    expect(kindOn("2026-02-28")).toBe("rest");
  });

  it("AC2: during Ramadan the seasonal schedule sets 6 hours, and overtime counts against it", () => {
    const base: ScheduleAssignment = {
      layer: "base",
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      kind: "fixed_shift",
      shiftId: "DAY",
      weekly: null,
      rotation: null,
      anchorDate: null,
    };
    const ramadan: ScheduleAssignment = {
      ...base,
      layer: "seasonal",
      effectiveFrom: "2026-02-18",
      effectiveTo: "2026-03-20",
      shiftId: "RAMADAN",
    };
    const facts = { assignments: [base, ramadan], override: null, isHoliday: false, workWeek: [0, 1, 2, 3, 4] };
    expect(resolveDay("2026-03-01", facts)).toEqual({ kind: "shift", shiftId: "RAMADAN", source: "seasonal" });
    expect(resolveDay("2026-03-22", facts)).toEqual({ kind: "shift", shiftId: "DAY", source: "base" });
    const r = rules({ type: "fixed", segments: [{ start: "09:00", end: "15:00" }], breaks: [] });
    expect(r.scheduledMinutes).toBe(360);
    expect(working(r, inOut("09:00", "16:00"))).toMatchObject({ workedMinutes: 420, overtimeCandidateMinutes: 60 });
  });

  it("estimates Ramadan from the Umm al-Qura calendar", () => {
    const [range] = ramadanEstimate(2026);
    expect(range?.from).toBe("2026-02-18");
    expect(range?.to).toBe("2026-03-19");
  });

  it("a holiday beats the schedule, and a one-day override beats both layers", () => {
    const base: ScheduleAssignment = {
      layer: "base",
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      kind: "weekly",
      shiftId: null,
      weekly: [null, "A", "A", "A", "A", "A", null],
      rotation: null,
      anchorDate: null,
    };
    const facts = { assignments: [base], override: null, isHoliday: false, workWeek: [] };
    expect(resolveDay("2026-03-02", facts)).toEqual({ kind: "shift", shiftId: "A", source: "base" }); // Monday
    expect(resolveDay("2026-03-01", facts)).toEqual({ kind: "rest", source: "base" }); // Sunday
    expect(resolveDay("2026-03-01", { ...facts, override: { shiftId: "B" } })).toEqual({
      kind: "shift",
      shiftId: "B",
      source: "override",
    });
    expect(resolveDay("2026-03-02", { ...facts, override: { shiftId: "B" }, isHoliday: true })).toEqual({
      kind: "holiday",
    });
    expect(resolveDay("2025-12-31", facts)).toEqual({ kind: "unscheduled" });
  });
});

describe("geofence (MODULES G AC2, CALCULATIONS §4.2)", () => {
  const fence = { id: "f", latitude: 24.7136, longitude: 46.6753, radiusM: 100, accuracyAllowanceM: 50 };
  const north = (metres: number) => ({ latitude: fence.latitude + metres / 111_195, longitude: fence.longitude });

  it("rejects a check-in 300 m from a 100 m fence with 20 m accuracy", () => {
    expect(checkFences(north(300), 20, [fence])).toMatchObject({ inside: false, nearestFenceId: "f" });
  });

  it("allows radius plus the reported accuracy, up to the allowance", () => {
    expect(checkFences(north(115), 20, [fence]).inside).toBe(true);
    expect(checkFences(north(115), null, [fence]).inside).toBe(false);
    expect(checkFences(north(160), 500, [fence]).inside).toBe(false); // allowance caps it at 150
  });
});

describe("attendance boundaries (TESTING §3.2)", () => {
  it("night shift across midnight and the month end", () => {
    const r = rules(NIGHT_SHIFT);
    const checkIn = new Date("2026-03-31T19:00:00Z"); // 22:00 on 31 March
    const checkOut = new Date("2026-04-01T03:30:00Z"); // 06:30 on 1 April
    expect(zonedMidnight("2026-03-31", TZ).toISOString()).toBe("2026-03-30T21:00:00.000Z");
    const punches: Punch[] = [
      { type: "check_in", at: minutesInto("2026-03-31", checkIn, TZ) },
      { type: "check_out", at: minutesInto("2026-03-31", checkOut, TZ) },
    ];
    expect(punches.map((p) => p.at)).toEqual([1_320, 1_830]);
    expect(working(r, punches)).toMatchObject({ workedMinutes: 480, shortMinutes: 0, status: "present" });
  });

  it("split shift: each segment on its own, the day's figures summed", () => {
    const r = rules({
      type: "split",
      segments: [
        { start: "08:00", end: "12:00" },
        { start: "16:00", end: "20:00" },
      ],
      breaks: [],
    });
    expect(r.scheduledMinutes).toBe(480);
    const punches = [...inOut("08:05", "12:00"), ...inOut("16:20", "20:00")];
    expect(working(r, punches)).toMatchObject({
      lateMinutes: 20,
      workedMinutes: 460,
      shortMinutes: 20,
      status: "partial",
    });
    expect(working(r, inOut("08:00", "12:00"))).toMatchObject({
      workedMinutes: 240,
      shortMinutes: 240,
      status: "partial",
      flags: { missedSegments: 1 },
    });
  });

  it("duplicate punches don't change the day", () => {
    const r = rules(DAY_SHIFT);
    const punches = [
      punch("check_in", "08:00"),
      punch("check_in", "08:01"),
      punch("check_out", "17:00"),
      punch("check_out", "17:00"),
    ];
    expect(working(r, punches)).toMatchObject({ workedMinutes: 480, lateMinutes: 0, status: "present" });
  });

  it("missing check-out: still at work before the day closes, incomplete after", () => {
    const r = rules(DAY_SHIFT);
    const punches = [punch("check_in", "08:30")];
    expect(working(r, punches, { closed: false })).toMatchObject({
      status: "partial",
      lateMinutes: 30,
      flags: { open: true },
    });
    expect(working(r, punches)).toMatchObject({
      status: "incomplete",
      workedMinutes: 0,
      flags: { missingCheckOut: true },
    });
    expect(closeMinute({ kind: "working", rules: r })).toBe(at("21:00"));
  });

  it("a working day with no punches isn't recorded until it closes", () => {
    expect(working(rules(DAY_SHIFT), [], { closed: false }).status).toBeNull();
  });

  it("grace THRESHOLD vs DEDUCTIBLE, on arrival and departure", () => {
    const threshold = rules(DAY_SHIFT);
    const deductible = rules(DAY_SHIFT, { graceMode: "DEDUCTIBLE" });
    // 8 minutes late, 12 minutes early.
    expect(working(threshold, inOut("08:08", "16:48"))).toMatchObject({ lateMinutes: 0, earlyMinutes: 12 });
    expect(working(deductible, inOut("08:08", "16:48"))).toMatchObject({ lateMinutes: 0, earlyMinutes: 2 });
  });

  it("a punch on a holiday: every minute worked is holiday overtime", () => {
    const day = evaluateDay({
      schedule: { kind: "holiday" },
      punches: inOut("09:00", "13:00"),
      breakMode: "SCHEDULED",
      closed: true,
    });
    expect(day).toMatchObject({
      status: "holiday",
      workedMinutes: 240,
      overtimeCandidateMinutes: 240,
      overtimeKind: "holiday",
    });
    const rest = evaluateDay({
      schedule: { kind: "rest" },
      punches: inOut("09:00", "09:20"),
      breakMode: "SCHEDULED",
      closed: true,
    });
    expect(rest).toMatchObject({ status: "rest_day", overtimeCandidateMinutes: 20, overtimeKind: "rest_day" });
  });

  it("overtime below the minimum block isn't overtime; early check-in counts only when set", () => {
    expect(working(rules(DAY_SHIFT), inOut("08:00", "17:20"))).toMatchObject({
      workedMinutes: 500,
      overtimeCandidateMinutes: 0,
    });
    expect(working(rules(DAY_SHIFT), inOut("07:30", "17:00")).overtimeCandidateMinutes).toBe(0);
    expect(working(rules(DAY_SHIFT, { earlyCheckinCounts: true }), inOut("07:30", "17:00"))).toMatchObject({
      workedMinutes: 510,
      overtimeCandidateMinutes: 30,
    });
  });

  it("punched breaks replace the scheduled one when the company punches breaks", () => {
    const punches = [...inOut("08:00", "17:00"), punch("break_start", "12:00"), punch("break_end", "12:45")];
    expect(working(rules(DAY_SHIFT), punches, { breakMode: "PUNCHED" })).toMatchObject({ workedMinutes: 495 });
    // A fixed break is taken off only where it overlaps time worked.
    const fixed = rules({ ...DAY_SHIFT, breaks: [{ minutes: 60, paid: false, start: "12:00" }] });
    expect(working(fixed, inOut("08:00", "11:00"))).toMatchObject({ workedMinutes: 180, shortMinutes: 300 });
  });

  it("days without a schedule record time but expect nothing", () => {
    const day = evaluateDay({
      schedule: { kind: "unscheduled" },
      punches: inOut("09:00", "12:00"),
      breakMode: "SCHEDULED",
      closed: true,
    });
    expect(day).toMatchObject({
      status: "present",
      workedMinutes: 180,
      overtimeCandidateMinutes: 0,
      flags: { noSchedule: true },
    });
  });
});

describe("which work date a punch belongs to", () => {
  const night = dayWindow({ kind: "working", rules: rules(NIGHT_SHIFT) });
  const morning = dayWindow({ kind: "working", rules: rules(DAY_SHIFT) });

  it("a late arrival for last night's shift belongs to last night", () => {
    expect(
      workDateOf({ type: "check_in", minutesToday: at("00:30"), previous: night, today: morning, previousOpen: false }),
    ).toBe("previous");
  });

  it("the day shift after a night shift starts a new day", () => {
    expect(
      workDateOf({ type: "check_in", minutesToday: at("07:30"), previous: night, today: morning, previousOpen: false }),
    ).toBe("today");
  });

  it("a check-out after midnight closes yesterday's open check-in on a day off", () => {
    const off = { kind: "off" } as const;
    expect(
      workDateOf({ type: "check_out", minutesToday: at("02:00"), previous: off, today: off, previousOpen: true }),
    ).toBe("previous");
    expect(
      workDateOf({ type: "check_out", minutesToday: at("09:00"), previous: off, today: off, previousOpen: true }),
    ).toBe("today");
  });
});

describe("shift definitions (MODULES H)", () => {
  it("checks each type's shape, the span and the breaks", () => {
    expect(normalizeShift({ type: "fixed", segments: [{ start: "22:00", end: "06:00" }], breaks: [] })).toEqual({
      ok: false,
      error: "errors.shifts.segmentsForType",
    });
    expect(normalizeShift({ type: "split", segments: [{ start: "08:00", end: "12:00" }], breaks: [] })).toEqual({
      ok: false,
      error: "errors.shifts.segmentsForType",
    });
    expect(normalizeShift({ ...DAY_SHIFT, breaks: [{ minutes: 60, paid: false, start: "16:30" }] })).toEqual({
      ok: false,
      error: "errors.shifts.breakOutside",
    });
    expect(normalizeShift({ ...DAY_SHIFT, breaks: [{ minutes: 600, paid: false, start: null }] })).toEqual({
      ok: false,
      error: "errors.shifts.breaksTooLong",
    });
    const paidBreak = normalizeShift({ ...DAY_SHIFT, breaks: [{ minutes: 30, paid: true, start: null }] });
    expect(paidBreak.ok && paidBreak.shift.scheduledMinutes).toBe(540);
    const night = normalizeShift(NIGHT_SHIFT);
    expect(night.ok && night.shift.segments).toEqual([{ start: 1_320, end: 1_830 }]);
  });
});

describe("days with approved leave (Phase 10)", () => {
  const r = rules(DAY_SHIFT);

  it("a full day of leave expects nothing, even before the day closes", () => {
    for (const closed of [true, false]) {
      expect(working(r, [], { closed, leave: { full: true, minutes: 480 } })).toMatchObject({
        status: "leave",
        scheduledMinutes: 480,
        shortMinutes: 0,
        flags: { leave: true },
      });
    }
  });

  it("a half day expects the other half: no punches is short time, not an absence", () => {
    expect(working(r, [], { leave: { full: false, minutes: 240 } })).toMatchObject({
      status: "partial",
      shortMinutes: 240,
      flags: { leaveMinutes: 240 },
    });
  });

  it("an afternoon off after a morning's work is a full day, with no early departure", () => {
    expect(working(r, inOut("08:00", "13:00"), { leave: { full: false, minutes: 240 } })).toMatchObject({
      status: "present",
      workedMinutes: 240,
      earlyMinutes: 0,
      shortMinutes: 0,
      overtimeCandidateMinutes: 0,
    });
  });

  it("a rest day stays a rest day; a day without a schedule shows as leave", () => {
    const off = (kind: "rest" | "unscheduled") =>
      evaluateDay({
        schedule: { kind },
        punches: [],
        breakMode: "SCHEDULED",
        closed: true,
        leave: { full: true, minutes: 0 },
      });
    expect(off("rest").status).toBe("rest_day");
    expect(off("unscheduled").status).toBe("leave");
  });
});
