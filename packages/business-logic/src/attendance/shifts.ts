import { parseClock } from "./time";

/**
 * Shift definitions (MODULES H, CALCULATIONS §4.1). Stored as clock times; normalised to
 * minutes on the work date's clock: a night shift's end is past 1,440, and each segment of a
 * split shift starts after the previous one ends.
 */

export const SHIFT_TYPES = ["fixed", "night", "split"] as const;
export type ShiftType = (typeof SHIFT_TYPES)[number];

export type ShiftDefinition = {
  type: ShiftType;
  /** Clock times "HH:MM". A segment that ends at or before its start crosses midnight. */
  segments: readonly { start: string; end: string }[];
  /** A fixed break has a start time; a floating break doesn't. */
  breaks: readonly { minutes: number; paid: boolean; start: string | null }[];
};

export type Segment = { start: number; end: number };
export type NormalBreak = { minutes: number; paid: boolean; start: number | null };

export type NormalShift = {
  segments: Segment[];
  breaks: NormalBreak[];
  /** Segment time minus unpaid breaks (CALCULATIONS §4.1 "scheduled work minutes"). */
  scheduledMinutes: number;
  crossesMidnight: boolean;
};

export type ShiftError =
  | "errors.shifts.segmentsForType"
  | "errors.shifts.segmentTooShort"
  | "errors.shifts.spanTooLong"
  | "errors.shifts.breakOutside"
  | "errors.shifts.breaksTooLong";

const DAY = 1_440;
/** Shortest segment accepted: 15 minutes. */
const MIN_SEGMENT = 15;

export function normalizeShift(
  def: ShiftDefinition,
): { ok: true; shift: NormalShift } | { ok: false; error: ShiftError } {
  const segments: Segment[] = [];
  let cursor = Number.NEGATIVE_INFINITY;
  for (const s of def.segments) {
    let start = parseClock(s.start);
    if (start < cursor) start += DAY;
    let end = parseClock(s.end);
    while (end <= start) end += DAY;
    if (start < cursor || end - start < MIN_SEGMENT) return { ok: false, error: "errors.shifts.segmentTooShort" };
    segments.push({ start, end });
    cursor = end;
  }
  const first = segments[0];
  const last = segments.at(-1);
  if (!first || !last) return { ok: false, error: "errors.shifts.segmentsForType" };
  const crossesMidnight = last.end > DAY;
  const shapeOk =
    (def.type === "fixed" && segments.length === 1 && !crossesMidnight) ||
    (def.type === "night" && segments.length === 1 && crossesMidnight) ||
    (def.type === "split" && segments.length >= 2 && segments.length <= 4);
  if (!shapeOk) return { ok: false, error: "errors.shifts.segmentsForType" };
  if (last.end - first.start > DAY) return { ok: false, error: "errors.shifts.spanTooLong" };

  const breaks: NormalBreak[] = [];
  for (const b of def.breaks) {
    if (b.start === null) {
      breaks.push({ minutes: b.minutes, paid: b.paid, start: null });
      continue;
    }
    let start = parseClock(b.start);
    if (start < first.start) start += DAY;
    const inside = segments.some((s) => start >= s.start && start + b.minutes <= s.end);
    if (!inside) return { ok: false, error: "errors.shifts.breakOutside" };
    breaks.push({ minutes: b.minutes, paid: b.paid, start });
  }
  const segmentMinutes = segments.reduce((sum, s) => sum + (s.end - s.start), 0);
  const unpaid = breaks.filter((b) => !b.paid).reduce((sum, b) => sum + b.minutes, 0);
  const allBreaks = breaks.reduce((sum, b) => sum + b.minutes, 0);
  if (allBreaks >= segmentMinutes) return { ok: false, error: "errors.shifts.breaksTooLong" };
  return { ok: true, shift: { segments, breaks, scheduledMinutes: segmentMinutes - unpaid, crossesMidnight } };
}
