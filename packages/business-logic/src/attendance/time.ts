/**
 * Attendance time frames (CALCULATIONS §1.4). Instants are stored in UTC; attendance logic
 * works in the branch's time zone. A work day's clock is "minutes since local midnight of the
 * work date": a night shift's end is past 1,440, an early check-in can be negative.
 */

const MINUTE_MS = 60_000;
const DAY_MINUTES = 1_440;

/** Offset of `tz` from UTC at `instant`, in milliseconds (local wall time minus UTC). */
function offsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wall - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The UTC instant of local midnight at the start of `date` (YYYY-MM-DD) in `timeZone`. */
export function zonedMidnight(date: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  // Two passes settle the offset even on a day when it changes (none in Saudi Arabia).
  let instant = guess - offsetMs(new Date(guess), timeZone);
  instant = guess - offsetMs(new Date(instant), timeZone);
  return new Date(instant);
}

/** Minutes from local midnight of `workDate` to `instant` (negative before, above 1,440 next day). */
export function minutesInto(workDate: string, instant: Date, timeZone: string): number {
  return Math.floor((instant.getTime() - zonedMidnight(workDate, timeZone).getTime()) / MINUTE_MS);
}

/** The instant `minutes` after local midnight of `workDate`. */
export function instantAt(workDate: string, minutes: number, timeZone: string): Date {
  return new Date(zonedMidnight(workDate, timeZone).getTime() + minutes * MINUTE_MS);
}

/** "HH:MM" → minutes since midnight. */
export function parseClock(value: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new Error(`Invalid clock time: ${value}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Minutes (any day) → "HH:MM" on a 24-hour clock. */
export function formatClock(minutes: number): string {
  const m = ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Whole days from `from` to `to` (YYYY-MM-DD), negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Day of the week of a date: 0 = Sunday … 6 = Saturday (the company work-week convention). */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}
