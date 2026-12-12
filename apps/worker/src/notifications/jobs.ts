import { createClient } from "@dmhr/database";
import { type Mailer, createExpoPush } from "@dmhr/notifications";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import type { WorkerEnv } from "../env";
import { log } from "../log";
import { handleRealtime } from "../outbox/handlers";
import { QUEUES, SYSTEM_TZ } from "../queues";
import { checkPushReceipts, deliverNotification } from "./deliver";

/**
 * Notification delivery (Phase 14, MODULES P): each `notification.created` event nudges the
 * recipient's open tabs (realtime, best effort), then goes out by email and push as they
 * prefer. Push receipts are checked every 15 minutes.
 */
export async function startNotifications(
  boss: PgBoss,
  env: WorkerEnv,
  platform: Pool,
  mailer: Mailer,
): Promise<() => Promise<void>> {
  const db = createClient({
    connectionString: env.DATABASE_URL_PLATFORM,
    applicationName: "dmhr-worker-notifications",
    max: 3,
  });
  const push = createExpoPush({ baseUrl: env.EXPO_PUSH_URL, accessToken: env.EXPO_ACCESS_TOKEN });
  await boss.createQueue(QUEUES.deliver, {
    retryLimit: 5,
    retryDelay: 15,
    retryBackoff: true,
    deadLetter: QUEUES.deadLetter,
    deleteAfterSeconds: 86_400,
  });
  await boss.work<{ outboxId: string }>(QUEUES.deliver, { pollingIntervalSeconds: 1 }, async (jobs) => {
    for (const job of jobs) {
      await handleRealtime(platform, job.data.outboxId).catch((error: unknown) => {
        log("error", "realtime signal failed", { error: error instanceof Error ? error.message : String(error) });
      });
      const { rows } = await platform.query<{ payload: { notificationId?: string } }>(
        "SELECT payload FROM outbox_event WHERE id = $1",
        [job.data.outboxId],
      );
      const notificationId = rows[0]?.payload.notificationId;
      if (!notificationId) continue;
      const result = await deliverNotification({ db, mailer, push, appUrl: env.APP_URL }, notificationId);
      if (result.email === "sent" || result.push > 0)
        log("info", "notification delivered", { notificationId, ...result });
    }
  });
  await boss.createQueue(QUEUES.pushReceipts, { policy: "singleton", retryLimit: 1, deleteAfterSeconds: 86_400 });
  await boss.schedule(QUEUES.pushReceipts, "*/15 * * * *", null, { tz: SYSTEM_TZ });
  await boss.work(QUEUES.pushReceipts, async () => {
    const summary = await checkPushReceipts({ db, push });
    if (summary.checked > 0) log("info", "push receipts", summary);
  });
  return async () => {
    await db.$disconnect();
  };
}
