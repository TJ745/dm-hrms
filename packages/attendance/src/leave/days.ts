import type { CalendarDay } from "@dmhr/business-logic";
import type { DayPlan } from "../plan";

/**
 * What each date is for leave counting (MODULES I AC2): a scheduled shift is a working day; a
 * rest day or a public holiday isn't. A date with nothing scheduled falls back on the work
 * calendar (its work week, less holidays), so employees without a roster still count right.
 */
export function leaveCalendar(plans: readonly DayPlan[]): CalendarDay[] {
  return plans.map((p) => ({
    date: p.date,
    employed: p.employed,
    kind:
      p.schedule.kind === "working"
        ? "work"
        : p.schedule.kind === "holiday"
          ? "holiday"
          : p.schedule.kind === "rest"
            ? "rest"
            : p.calendarWorkday
              ? "work"
              : "rest",
  }));
}
