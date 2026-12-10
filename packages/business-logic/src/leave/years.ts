import { addDays } from "../organization/hijri";

/**
 * Leave years and service (CALCULATIONS §6.1). Dates are ISO `YYYY-MM-DD` strings, compared as
 * strings. The leave year is the company setting: the service year (from the hire date's
 * anniversary, the Saudi preset) or the calendar year.
 */

export type LeaveYearBasis = "SERVICE_YEAR" | "CALENDAR_YEAR";

const pad = (n: number) => String(n).padStart(2, "0");
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** The hire date's anniversary in `year`; 29 February falls on 28 February in other years. */
export function anniversaryIn(hireDate: string, year: number): string {
  const [, m, d] = hireDate.split("-").map(Number) as [number, number, number];
  const day = m === 2 && d === 29 && !isLeap(year) ? 28 : d;
  return `${year}-${pad(m)}-${pad(day)}`;
}

/** Completed years of service on `date` (the anniversary itself completes a year). */
export function completedServiceYears(hireDate: string, date: string): number {
  if (date < hireDate) return 0;
  const hireYear = Number(hireDate.slice(0, 4));
  const year = Number(date.slice(0, 4));
  const years = year - hireYear;
  return date >= anniversaryIn(hireDate, year) ? years : years - 1;
}

/** Completed months of service on `date` (eligibility checks). */
export function completedServiceMonths(hireDate: string, date: string): number {
  if (date < hireDate) return 0;
  const [hy, hm, hd] = hireDate.split("-").map(Number) as [number, number, number];
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const months = (y - hy) * 12 + (m - hm);
  return d >= hd ? months : months - 1;
}

export type LeaveYear = { start: string; end: string };

/** The leave year containing `date` (start and end both included). */
export function leaveYearOf(date: string, basis: LeaveYearBasis, hireDate: string): LeaveYear {
  const year = Number(date.slice(0, 4));
  if (basis === "CALENDAR_YEAR") return { start: `${year}-01-01`, end: `${year}-12-31` };
  const thisYear = anniversaryIn(hireDate, year);
  const start = date >= thisYear ? thisYear : anniversaryIn(hireDate, year - 1);
  const next = anniversaryIn(hireDate, Number(start.slice(0, 4)) + 1);
  return { start, end: addDays(next, -1) };
}

/** The leave year after the one starting on `start`. */
export function nextLeaveYear(year: LeaveYear, basis: LeaveYearBasis, hireDate: string): LeaveYear {
  return leaveYearOf(addDays(year.end, 1), basis, hireDate);
}

/** Days in a month, from any date in it. */
export function daysInMonth(date: string): number {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** First day of the month of `date`. */
export function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** Last day of the month of `date`. */
export function monthEnd(date: string): string {
  return `${date.slice(0, 7)}-${pad(daysInMonth(date))}`;
}

/** Adds whole months to a date, clamping the day to the target month's length. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = (total % 12) + 1;
  const last = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return `${ty}-${pad(tm)}-${pad(Math.min(d, last))}`;
}
