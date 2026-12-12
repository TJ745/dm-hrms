import "server-only";
import type { DbClient } from "@dmhr/database";
import { BULK_APPROVABLE_SUBJECTS } from "@dmhr/validation";
import { type TenantContext, inTenant } from "../../context";
import { DomainError } from "../../result";
import "../subjects";
import { decideTask } from "../workflow";

/**
 * Bulk approval (MODULES N, D67): leave requests, attendance corrections and overtime only.
 * Each task is decided on its own, exactly as if it were approved alone (its own checks, its own
 * transaction); the ones that fail are reported and stay open. Rejection is always one by one,
 * with a reason.
 */
export type BulkResult = {
  approved: string[];
  failed: { taskId: string; key: string; params?: Record<string, string | number> }[];
};

const bulkable = new Set<string>(BULK_APPROVABLE_SUBJECTS);

export async function bulkApprove(db: DbClient, ctx: TenantContext, taskIds: readonly string[]): Promise<BulkResult> {
  const ids = [...new Set(taskIds)];
  const tasks = await inTenant(db, ctx, (tx) =>
    tx.workflowTask.findMany({
      where: { tenantId: ctx.tenantId, id: { in: ids }, assigneeMembershipId: ctx.membershipId },
      select: { id: true, status: true, instance: { select: { subjectType: true } } },
    }),
  );
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const result: BulkResult = { approved: [], failed: [] };
  for (const taskId of ids) {
    const task = byId.get(taskId);
    if (!task) {
      result.failed.push({ taskId, key: "errors.notFound" });
      continue;
    }
    if (!bulkable.has(task.instance.subjectType)) {
      result.failed.push({ taskId, key: "errors.workflow.notBulk" });
      continue;
    }
    try {
      await decideTask(db, ctx, { taskId, decision: "approved", comment: null });
      result.approved.push(taskId);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      result.failed.push({ taskId, key: error.messageKey, params: error.params });
    }
  }
  return result;
}
