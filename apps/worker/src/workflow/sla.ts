import { localDate } from "@dmhr/business-logic";
import type { DbClient } from "@dmhr/database";
import { applyDelegation, escalateTask, notifyMember, remindTask } from "@dmhr/workflows/db";
import { SYSTEM_TZ } from "../queues";

const RUNNING = ["trialing", "active", "past_due"] as const;
const BATCH = 200;

/**
 * Approval timing (MODULES O; D69, D70), every few minutes:
 * - delegations whose start date has come move the approver's open tasks to the delegate;
 * - an approver whose task is past its SLA is reminded once;
 * - a task still open another SLA period later moves up (escalation).
 * Each item runs in its own transaction, so one failure doesn't hold up the rest. Suspended
 * tenants are left alone.
 */
export async function runWorkflowSla(
  db: DbClient,
  now = new Date(),
): Promise<{ delegations: number; reminded: number; escalated: number }> {
  const today = localDate(now, SYSTEM_TZ);
  const day = new Date(`${today}T00:00:00Z`);
  const running = { tenant: { status: { in: [...RUNNING] } } };

  const delegations = await db.delegation.findMany({
    where: { revokedAt: null, appliedAt: null, startDate: { lte: day }, endDate: { gte: day }, ...running },
    orderBy: { startDate: "asc" },
    take: BATCH,
    select: { id: true, tenantId: true },
  });
  for (const d of delegations) {
    await db.$transaction((tx) =>
      applyDelegation(tx, { tenantId: d.tenantId, delegationId: d.id, now, today, notify: notifyMember }),
    );
  }

  const due = await db.workflowTask.findMany({
    where: { status: "open", remindedAt: null, dueAt: { lte: now }, ...running },
    orderBy: { dueAt: "asc" },
    take: BATCH,
    select: { id: true, tenantId: true },
  });
  let reminded = 0;
  for (const t of due) {
    if (
      await db.$transaction((tx) => remindTask(tx, { tenantId: t.tenantId, taskId: t.id, now, notify: notifyMember }))
    )
      reminded++;
  }

  const overdue = await db.workflowTask.findMany({
    where: { status: "open", escalatesAt: { lte: now }, ...running },
    orderBy: { escalatesAt: "asc" },
    take: BATCH,
    select: { id: true, tenantId: true },
  });
  let escalated = 0;
  for (const t of overdue) {
    if (
      await db.$transaction((tx) =>
        escalateTask(tx, { tenantId: t.tenantId, taskId: t.id, now, today, notify: notifyMember }),
      )
    )
      escalated++;
  }
  return { delegations: delegations.length, reminded, escalated };
}
