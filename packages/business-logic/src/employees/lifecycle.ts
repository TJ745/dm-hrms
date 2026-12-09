import { addDays } from "../organization/hijri";

/**
 * Probation (CALCULATIONS §10 row 9, VERIFY): up to 90 days, extendable by written agreement to
 * 180 days in total. The end date is the last day of probation.
 */
export const PROBATION_DEFAULT_DAYS = 90;
export const PROBATION_MAX_DAYS = 180;

export function probationEnd(hireDate: string, days: number): string | null {
  return days > 0 ? addDays(hireDate, days - 1) : null;
}

/** Days from hire to the probation end, inclusive. */
export function probationLength(hireDate: string, endDate: string): number {
  return Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${hireDate}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Notice periods (CALCULATIONS §10 row 10, VERIFY): employee 30 days, employer 60 days. */
export const NOTICE_DEFAULT_DAYS = { employee: 30, employer: 60 } as const;

/** Employee statuses (MODULES E): pre-boarding → probation → active → on notice → exited. */
export type EmployeeStatus = "pre_boarding" | "probation" | "active" | "on_notice" | "exited";

/**
 * The status on `today` from the period's dates: before the hire date, pre-boarding; until the
 * probation end, probation; after notice is given, on notice; from the exit date, exited.
 */
export function statusOn(
  period: { hireDate: string; probationEndDate: string | null; noticeGivenOn: string | null; exitDate: string | null },
  today: string,
): EmployeeStatus {
  if (period.exitDate && today > period.exitDate) return "exited";
  if (today < period.hireDate) return "pre_boarding";
  if (period.noticeGivenOn && today >= period.noticeGivenOn) return "on_notice";
  if (period.probationEndDate && today <= period.probationEndDate) return "probation";
  return "active";
}
