import { createClient } from "@dmhr/database";
import type { PgBoss } from "pg-boss";
import type { WorkerEnv } from "../env";
import { log } from "../log";
import { QUEUES, SYSTEM_TZ } from "../queues";
import { runWorkflowSla } from "./sla";

/** Approval timing (Phase 14): delegations, reminders and escalation every five minutes. */
export async function startWorkflow(boss: PgBoss, env: WorkerEnv): Promise<() => Promise<void>> {
  const db = createClient({
    connectionString: env.DATABASE_URL_PLATFORM,
    applicationName: "dmhr-worker-workflow",
    max: 2,
  });
  await boss.createQueue(QUEUES.workflowSla, {
    policy: "singleton",
    retryLimit: 1,
    retryDelay: 60,
    deleteAfterSeconds: 86_400,
  });
  await boss.schedule(QUEUES.workflowSla, "*/5 * * * *", null, { tz: SYSTEM_TZ });
  await boss.work(QUEUES.workflowSla, async () => {
    const summary = await runWorkflowSla(db);
    if (summary.delegations + summary.reminded + summary.escalated > 0) log("info", "approval timing", summary);
  });
  return async () => {
    await db.$disconnect();
  };
}
