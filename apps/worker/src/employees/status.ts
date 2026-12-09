import { localDate } from "@dmhr/business-logic";
import type { DbClient } from "@dmhr/database";
import { SYSTEM_TZ } from "../queues";

/**
 * The daily status job (MODULES E states). Status follows the latest period's dates, exactly as
 * statusOn in @dmhr/business-logic: pre-boarding until the hire date, probation until its end,
 * on notice from the notice date, exited after the exit date. Only rows that change are
 * written. Runs as the platform role, which may update the status columns only.
 */
export async function syncEmployeeStatuses(db: DbClient, now = new Date()): Promise<number> {
  const today = localDate(now, SYSTEM_TZ);
  return db.$executeRaw`
    WITH last AS (
      SELECT DISTINCT ON (p.tenant_id, p.employee_id)
             p.tenant_id, p.employee_id, p.hire_date, p.probation_end_date, p.notice_given_on, p.exit_date
        FROM employment_period p
       ORDER BY p.tenant_id, p.employee_id, p.hire_date DESC
    ), calc AS (
      SELECT tenant_id, employee_id,
             (CASE
                WHEN exit_date IS NOT NULL AND ${today}::date > exit_date THEN 'exited'
                WHEN ${today}::date < hire_date THEN 'pre_boarding'
                WHEN notice_given_on IS NOT NULL AND ${today}::date >= notice_given_on THEN 'on_notice'
                WHEN probation_end_date IS NOT NULL AND ${today}::date <= probation_end_date THEN 'probation'
                ELSE 'active'
              END)::employee_status AS status
        FROM last
    )
    UPDATE employee e
       SET status = c.status, version = e.version + 1, updated_at = now()
      FROM calc c
     WHERE e.tenant_id = c.tenant_id AND e.id = c.employee_id
       AND e.deleted_at IS NULL AND e.status <> c.status`;
}
