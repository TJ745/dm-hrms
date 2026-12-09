import { createClient } from "@dmhr/database";
import type { PgBoss } from "pg-boss";
import type { WorkerEnv } from "../env";
import { log } from "../log";
import { QUEUES, SYSTEM_TZ } from "../queues";
import { runReminders } from "./reminders";
import { syncEmployeeStatuses } from "./status";

/**
 * Employee and document jobs (Phase 8): statuses just after midnight, reminders in the
 * morning, both in Riyadh time. Singleton queues: one run at a time across workers.
 */
export async function startEmployees(boss: PgBoss, env: WorkerEnv): Promise<() => Promise<void>> {
  const db = createClient({
    connectionString: env.DATABASE_URL_PLATFORM,
    applicationName: "dmhr-worker-employees",
    max: 2,
  });
  const queue = { policy: "singleton" as const, retryLimit: 2, retryDelay: 300, deleteAfterSeconds: 7 * 86_400 };
  await boss.createQueue(QUEUES.employeeStatus, queue);
  await boss.createQueue(QUEUES.reminders, queue);
  await boss.schedule(QUEUES.employeeStatus, "10 0 * * *", null, { tz: SYSTEM_TZ });
  await boss.schedule(QUEUES.reminders, "0 7 * * *", null, { tz: SYSTEM_TZ });
  await boss.work(QUEUES.employeeStatus, async () => {
    const changed = await syncEmployeeStatuses(db);
    log("info", "employee statuses", { changed });
  });
  await boss.work(QUEUES.reminders, async () => {
    const summary = await runReminders(db, env.APP_URL);
    log("info", "reminders", summary);
  });
  return async () => {
    await db.$disconnect();
  };
}
