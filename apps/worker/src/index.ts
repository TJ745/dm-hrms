import { PgBoss } from "pg-boss";
import { loadEnv } from "./env";
import { log } from "./log";
import { QUEUES, SYSTEM_TZ } from "./queues";

async function main() {
  const env = loadEnv();

  const boss = new PgBoss({
    connectionString: env.DATABASE_URL_JOBS,
    schema: "pgboss",
    // The schema already exists, owned by dmhr_jobs (db:bootstrap). The jobs role has no
    // CREATE on the database, and CREATE SCHEMA IF NOT EXISTS checks that privilege first.
    createSchema: false,
    application_name: "dmhr-worker",
    max: 5,
  });
  boss.on("error", (error: Error) => log("error", "pg-boss error", { error: error.message }));

  await boss.start();
  log("info", "worker started");

  await boss.createQueue(QUEUES.heartbeat);
  await boss.schedule(QUEUES.heartbeat, "* * * * *", null, { tz: SYSTEM_TZ });
  await boss.work(QUEUES.heartbeat, async (jobs) => {
    for (const job of jobs) log("info", "heartbeat", { jobId: job.id });
  });

  // Container platforms send SIGTERM before stopping: finish running jobs, then exit.
  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log("info", "worker stopping", { signal });
    await boss.stop({ graceful: true, timeout: 30_000 });
    log("info", "worker stopped");
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error: unknown) => {
  log("error", "worker failed to start", { error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});
