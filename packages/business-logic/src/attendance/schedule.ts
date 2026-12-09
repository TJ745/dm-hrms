import { addDays, gregorianDatesOf, gregorianOfHijri, hijriOf } from "../organization/hijri";
import { daysBetween, weekdayOf } from "./time";

/**
 * Who works when (MODULES H). An employee has at most one assignment per layer on a date (the
 * database refuses overlaps); the seasonal layer (for example Ramadan) overrides the base one,
 * a one-day override beats both, and a holiday from the work calendar beats everything.
 */

export const SCHEDULE_KINDS = ["fixed_shift", "weekly", "rotation"] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];
export type ScheduleLayer = "base" | "seasonal";

export type ScheduleAssignment = {
  layer: ScheduleLayer;
  effectiveFrom: string;
  /** Exclusive; null is open-ended. */
  effectiveTo: string | null;
  kind: ScheduleKind;
  /** fixed_shift: this shift on the calendar's working days, rest on the others. */
  shiftId: string | null;
  /** weekly: seven entries, Sunday first; null is a rest day. */
  weekly: readonly (string | null)[] | null;
  /** rotation: the pattern's days (null is a rest day), counted from the anchor date. */
  rotation: readonly (string | null)[] | null;
  anchorDate: string | null;
};

export type ScheduleOverride = { shiftId: string | null };

export type ScheduledDay =
  | { kind: "shift"; shiftId: string; source: ScheduleLayer | "override" }
  | { kind: "rest"; source: ScheduleLayer | "override" }
  | { kind: "holiday" }
  | { kind: "unscheduled" };

export type DayFacts = {
  assignments: readonly ScheduleAssignment[];
  override: ScheduleOverride | null;
  isHoliday: boolean;
  /** Working days of the employee's calendar (0 = Sunday … 6 = Saturday). */
  workWeek: readonly number[];
};

/** The assignment of a layer in effect on `date`, if any. */
export function assignmentOn(
  assignments: readonly ScheduleAssignment[],
  layer: ScheduleLayer,
  date: string,
): ScheduleAssignment | null {
  return (
    assignments.find(
      (a) => a.layer === layer && a.effectiveFrom <= date && (a.effectiveTo === null || date < a.effectiveTo),
    ) ?? null
  );
}

/** What one assignment says about `date`: a shift, or a rest day. */
export function shiftOf(a: ScheduleAssignment, date: string, workWeek: readonly number[]): string | null {
  switch (a.kind) {
    case "fixed_shift":
      return workWeek.includes(weekdayOf(date)) ? a.shiftId : null;
    case "weekly":
      return a.weekly?.[weekdayOf(date)] ?? null;
    case "rotation": {
      const days = a.rotation ?? [];
      if (days.length === 0 || !a.anchorDate) return null;
      const n = days.length;
      const index = (((daysBetween(a.anchorDate, date) % n) + n) % n) as number;
      return days[index] ?? null;
    }
  }
}

export function resolveDay(date: string, facts: DayFacts): ScheduledDay {
  if (facts.isHoliday) return { kind: "holiday" };
  if (facts.override) {
    return facts.override.shiftId
      ? { kind: "shift", shiftId: facts.override.shiftId, source: "override" }
      : { kind: "rest", source: "override" };
  }
  for (const layer of ["seasonal", "base"] as const) {
    const a = assignmentOn(facts.assignments, layer, date);
    if (!a) continue;
    const shiftId = shiftOf(a, date, facts.workWeek);
    return shiftId ? { kind: "shift", shiftId, source: layer } : { kind: "rest", source: layer };
  }
  return { kind: "unscheduled" };
}

/**
 * Estimated Ramadan dates in a Gregorian year (Umm al-Qura, MODULES H "Ramadan schedules"):
 * from 1 Ramadan to the day before 1 Shawwal. Estimates, like the Eid presets (D43): HR
 * confirms them. Usually one range; none when Ramadan starts in the previous year.
 */
export function ramadanEstimate(year: number): { from: string; to: string }[] {
  return gregorianDatesOf(year, 9, 1).flatMap((from) => {
    const shawwal1 = gregorianOfHijri({ year: hijriOf(from).year, month: 10, day: 1 });
    return shawwal1 ? [{ from, to: addDays(shawwal1, -1) }] : [];
  });
}
