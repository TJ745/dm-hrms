import { createClient } from "@dmhr/database";
import type { PgBoss } from "pg-boss";
import type { WorkerEnv } from "../env";
import { log } from "../log";
import { QUEUES, SYSTEM_TZ } from "../queues";
import { publishAnnouncements } from "./announcements";

/** Engagement jobs (Phase 13): announcements are announced a minute at most after they publish. */
export async function startEngagement(boss: PgBoss, env: WorkerEnv): Promise<() => Promise<void>> {
  const db = createClient({
    connectionString: env.DATABASE_URL_PLATFORM,
    applicationName: "dmhr-worker-engagement",
    max: 2,
  });
  await boss.createQueue(QUEUES.announcements, {
    policy: "singleton",
    retryLimit: 1,
    retryDelay: 30,
    deleteAfterSeconds: 86_400,
  });
  await boss.schedule(QUEUES.announcements, "* * * * *", null, { tz: SYSTEM_TZ });
  await boss.work(QUEUES.announcements, async () => {
    const summary = await publishAnnouncements(db);
    if (summary.published > 0) log("info", "announcements published", summary);
  });
  return async () => {
    await db.$disconnect();
  };
}
