import { createMailer } from "@dmhr/notifications";
import pg from "pg";
import { PgBoss } from "pg-boss";
import { startBilling } from "./billing/jobs";
import { startAttendance } from "./attendance/jobs";
import { startEmployees } from "./employees/jobs";
import { startEngagement } from "./engagement/jobs";
import { startNotifications } from "./notifications/jobs";
import { startWorkflow } from "./workflow/jobs";
import { startLeave } from "./leave/jobs";
import { startPayroll } from "./payroll/jobs";
import { startReports } from "./reports/jobs";
import { startSettlements } from "./settlements/jobs";
import { loadEnv } from "./env";
import { log } from "./log";
import { handleEmail, handleRealtime } from "./outbox/handlers";
import { relayBatch } from "./outbox/relay";
import { QUEUES, SYSTEM_TZ } from "./queues";
import { flushSentry, monitorJobs, startSentry } from "./sentry";

/** How often the relay looks for new outbox events (API_AND_SERVER_ACTIONS §7: "every few seconds"). */
const RELAY_INTERVAL_MS = 1_000;

async function main() {
  const env = loadEnv();
  startSentry(env);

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

  // The platform role reads the outbox across tenants (BYPASSRLS, narrow grants).
  const platform = new pg.Pool({
    connectionString: env.DATABASE_URL_PLATFORM,
    max: 4,
    application_name: "dmhr-worker",
  });
  platform.on("error", (error) => log("error", "platform pool error", { error: error.message }));
  // The pool's handler only covers idle clients. A connection reset while a client is checked out
  // (the relay holds one across `boss.send`) would otherwise be an unhandled 'error' event and stop
  // the worker; the pool discards the broken client when it is released.
  platform.on("connect", (client) =>
    client.on("error", (error) => log("error", "platform connection error", { error: error.message })),
  );

  const mailer = createMailer({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    user: env.SMTP_USER,
    password: env.SMTP_PASSWORD,
    from: env.EMAIL_FROM,
  });

  monitorJobs(boss);
  await boss.start();
  log("info", "worker started");
  await grantQueueCounters(env.DATABASE_URL_JOBS);

  await boss.createQueue(QUEUES.deadLetter);
  await boss.createQueue(QUEUES.email, {
    retryLimit: 5,
    retryDelay: 10,
    retryBackoff: true,
    deadLetter: QUEUES.deadLetter,
    // Jobs hold only an outbox ID, but there's no reason to keep them long.
    deleteAfterSeconds: 86_400,
  });
  await boss.createQueue(QUEUES.realtime, {
    retryLimit: 2,
    retryDelay: 2,
    expireInSeconds: 60,
    deleteAfterSeconds: 3_600,
  });

  await boss.createQueue(QUEUES.heartbeat);
  await boss.schedule(QUEUES.heartbeat, "* * * * *", null, { tz: SYSTEM_TZ });
  await boss.work(QUEUES.heartbeat, async (jobs) => {
    for (const job of jobs) log("info", "heartbeat", { jobId: job.id });
  });

  await boss.work<{ outboxId: string }>(QUEUES.email, { pollingIntervalSeconds: 1 }, async (jobs) => {
    for (const job of jobs) {
      const sent = await handleEmail(platform, mailer, job.data.outboxId);
      log("info", sent ? "email sent" : "email skipped", { outboxId: job.data.outboxId });
    }
  });
  await boss.work<{ outboxId: string }>(QUEUES.realtime, { pollingIntervalSeconds: 1 }, async (jobs) => {
    for (const job of jobs) await handleRealtime(platform, job.data.outboxId);
  });

  const stopBilling = await startBilling(boss, env);
  const stopEmployees = await startEmployees(boss, env);
  const stopAttendance = await startAttendance(boss, env);
  const stopLeave = await startLeave(boss, env);
  const stopPayroll = await startPayroll(boss, env);
  const stopSettlements = await startSettlements(boss, env);
  const stopReports = await startReports(boss, env);
  const stopEngagement = await startEngagement(boss, env);
  const stopNotifications = await startNotifications(boss, env, platform, mailer);
  const stopWorkflow = await startWorkflow(boss, env);

  // The relay: a short loop rather than a cron job, since cron's smallest step is a minute.
  let stopping = false;
  let relaying: Promise<void> = Promise.resolve();
  const tick = async () => {
    try {
      await relayBatch(platform, async (queue, outboxId) => {
        await boss.send(queue, { outboxId }, { id: outboxId });
      });
    } catch (error) {
      log("error", "outbox relay failed", { error: error instanceof Error ? error.message : String(error) });
    }
  };
  const timer = setInterval(() => {
    if (stopping) return;
    relaying = relaying.then(tick);
  }, RELAY_INTERVAL_MS);

  // Container platforms send SIGTERM before stopping: finish running jobs, then exit.
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    log("info", "worker stopping", { signal });
    await relaying;
    await boss.stop({ graceful: true, timeout: 30_000 });
    await stopBilling();
    await stopEmployees();
    await stopAttendance();
    await stopLeave();
    await stopPayroll();
    await stopSettlements();
    await stopReports();
    await stopEngagement();
    await stopNotifications();
    await stopWorkflow();
    await platform.end();
    log("info", "worker stopped");
    await flushSentry();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

/**
 * The ops health check (/api/health/ops, D89) reads pg-boss's queue counters on the platform
 * role: these columns of pgboss.queue only, never the jobs. pg-boss owns the table, so the
 * grant is made here, after it has created it, and is repeated harmlessly on every start.
 */
async function grantQueueCounters(jobsUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: jobsUrl, application_name: "dmhr-worker-grants" });
  try {
    await client.connect();
    await client.query("GRANT USAGE ON SCHEMA pgboss TO dmhr_platform");
    await client.query(
      "GRANT SELECT (name, queued_count, ready_count, active_count, failed_count, ready_oldest_seconds) ON pgboss.queue TO dmhr_platform",
    );
  } catch (error) {
    log("warn", "queue counter grant failed", { error: error instanceof Error ? error.message : String(error) });
  } finally {
    await client.end().catch(() => undefined);
  }
}

main().catch(async (error: unknown) => {
  log("error", "worker failed to start", { error: error instanceof Error ? error.message : String(error) });
  await flushSentry();
  process.exit(1);
});
