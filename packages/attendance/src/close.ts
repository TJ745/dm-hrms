import { addDays, localDate } from "@dmhr/business-logic";
import type { DbClient } from "@dmhr/database";
import { recalculateDays } from "./engine";
import { ATTENDANCE_DEFAULT_TZ } from "./plan";

/**
 * The day-close pass (worker, hourly): days whose close time has passed are calculated once
 * more as closed, so absences and missing check-outs count (CALCULATIONS §4.1). Covers the
 * last week, so a worker outage of a few days is caught up. Only employees with a schedule,
 * an override, a punch or an open day in that week can have a day to close.
 */
export const CLOSE_LOOKBACK_DAYS = 7;

export type CloseSummary = { employees: number; closed: number; failed: number };

export async function closeDueDays(db: DbClient, tenantId: string, now: Date): Promise<CloseSummary> {
  const to = localDate(now, ATTENDANCE_DEFAULT_TZ);
  const from = addDays(to, -CLOSE_LOOKBACK_DAYS);
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT e.id::text AS id
      FROM employee e
     WHERE e.tenant_id = ${tenantId}::uuid AND e.deleted_at IS NULL
       AND (EXISTS (SELECT 1 FROM schedule_assignment a
                     WHERE a.tenant_id = e.tenant_id AND a.employee_id = e.id
                       AND a.effective_from <= ${to}::date AND (a.effective_to IS NULL OR a.effective_to > ${from}::date))
         OR EXISTS (SELECT 1 FROM schedule_override o
                     WHERE o.tenant_id = e.tenant_id AND o.employee_id = e.id AND o.date BETWEEN ${from}::date AND ${to}::date)
         OR EXISTS (SELECT 1 FROM attendance_event v
                     WHERE v.tenant_id = e.tenant_id AND v.employee_id = e.id AND v.work_date BETWEEN ${from}::date AND ${to}::date)
         OR EXISTS (SELECT 1 FROM attendance_day d
                     WHERE d.tenant_id = e.tenant_id AND d.employee_id = e.id AND NOT d.closed
                       AND d.work_date BETWEEN ${from}::date AND ${to}::date))
     ORDER BY e.id`;
  const summary: CloseSummary = { employees: rows.length, closed: 0, failed: 0 };
  for (const { id } of rows) {
    try {
      const days = await db.$transaction((tx) =>
        recalculateDays(tx, { tenantId, employeeId: id, from, to, now, closeOnly: true }),
      );
      summary.closed += days.filter((d) => !d.skipped && !d.locked && d.closed && d.status !== null).length;
    } catch {
      // One employee's bad data must not stop the rest; the next run tries again.
      summary.failed += 1;
    }
  }
  return summary;
}
