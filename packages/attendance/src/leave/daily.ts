import type { DbClient } from "@dmhr/database";
import { loadLeaveEmployee, loadPolicies } from "./employee";
import { closeYears, postDueAccrual, reconcileBalances } from "./ledger";

/**
 * The daily leave pass of one tenant (worker): accrual that is due is posted, leave years that
 * are over are closed (carry-forward, expiry or encashment), carried days past their expiry
 * expire, and every balance row is checked against its ledger. Each employee runs in a
 * transaction of their own, so one employee's bad data doesn't stop the rest; everything is
 * idempotent, so a missed day is caught up by the next run.
 */
export type LeaveDaySummary = {
  employees: number;
  posted: number;
  closed: number;
  expired: number;
  fixed: number;
  failed: number;
};

export async function runLeaveDay(db: DbClient, tenantId: string, today: string): Promise<LeaveDaySummary> {
  const pairs = await db.$queryRaw<{ employeeId: string; leaveTypeId: string }[]>`
    SELECT DISTINCT e.id::text AS "employeeId", t.id::text AS "leaveTypeId"
      FROM employee e
      JOIN employment_record r ON r.tenant_id = e.tenant_id AND r.employee_id = e.id
      JOIN leave_type t ON t.tenant_id = e.tenant_id AND t.company_id = r.company_id AND t.uses_balance
     WHERE e.tenant_id = ${tenantId}::uuid AND e.deleted_at IS NULL
    UNION
    SELECT DISTINCT b.employee_id::text, b.leave_type_id::text
      FROM leave_balance b
     WHERE b.tenant_id = ${tenantId}::uuid AND NOT b.closed
     ORDER BY 1, 2`;
  const byEmployee = new Map<string, string[]>();
  for (const p of pairs) byEmployee.set(p.employeeId, [...(byEmployee.get(p.employeeId) ?? []), p.leaveTypeId]);
  const summary: LeaveDaySummary = {
    employees: byEmployee.size,
    posted: 0,
    closed: 0,
    expired: 0,
    fixed: 0,
    failed: 0,
  };
  for (const [employeeId, typeIds] of byEmployee) {
    try {
      const s = await db.$transaction(async (tx) => {
        const emp = await loadLeaveEmployee(tx, tenantId, employeeId);
        const out = { posted: 0, closed: 0, expired: 0 };
        if (!emp?.service) return out;
        for (const typeId of typeIds) {
          const policies = await loadPolicies(tx, tenantId, typeId);
          out.posted += (await postDueAccrual(tx, emp, typeId, policies, today)).posted;
          const c = await closeYears(tx, emp, typeId, policies, today);
          out.closed += c.closed;
          out.expired += c.expired;
        }
        return out;
      });
      summary.posted += s.posted;
      summary.closed += s.closed;
      summary.expired += s.expired;
    } catch {
      summary.failed += 1;
    }
  }
  summary.fixed = (await db.$transaction((tx) => reconcileBalances(tx, tenantId))).fixed;
  return summary;
}
