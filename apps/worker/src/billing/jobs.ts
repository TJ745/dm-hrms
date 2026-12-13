import { BillingService, createPaymentProvider, parseEncryptionKey, ZatcaService } from "@dmhr/billing";
import { createClient } from "@dmhr/database";
import { createStorage } from "@dmhr/storage";
import type { PgBoss } from "pg-boss";
import type { Browser } from "playwright-core";
import type { WorkerEnv } from "../env";
import { log } from "../log";
import { launchPdfBrowser } from "../pdf/render";
import { QUEUES, SYSTEM_TZ } from "../queues";
import { cleanupFiles } from "../files/cleanup";
import { purgeDueTenants } from "../tenants/purge";
import { handleDocumentCleared } from "./document";

/** How many documents one ZATCA job clears before handing the queue back. */
const ZATCA_BATCH = 50;

/**
 * Billing jobs (Phase 6): the hourly billing run, daily usage snapshots, ZATCA clearance and
 * invoice PDFs. Billing and ZATCA work runs on singleton queues, so only one job of each is
 * active across all worker processes; the database locks guard the rest. The daily files
 * cleanup (Phase 7) and tenant purge (Phase 17) run here too, sharing the platform client and
 * storage.
 */
export async function startBilling(boss: PgBoss, env: WorkerEnv): Promise<() => Promise<void>> {
  const db = createClient({
    connectionString: env.DATABASE_URL_PLATFORM,
    applicationName: "dmhr-worker-billing",
    max: 3,
  });
  const provider = createPaymentProvider({
    provider: env.PAYMENT_PROVIDER,
    webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
    appUrl: env.APP_URL,
    moyasar: { secretKey: env.MOYASAR_SECRET_KEY, publishableKey: env.MOYASAR_PUBLISHABLE_KEY },
  });
  const billing = new BillingService({ db, provider, appUrl: env.APP_URL });
  const zatca = new ZatcaService({ db, encryptionKey: parseEncryptionKey(env.BILLING_ENCRYPTION_KEY) });
  const storage = createStorage({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  });
  let browser: Promise<Browser> | undefined;
  const getBrowser = () => (browser ??= launchPdfBrowser());

  await boss.createQueue(QUEUES.billingTick, { policy: "singleton", retryLimit: 0, deleteAfterSeconds: 7 * 86_400 });
  await boss.createQueue(QUEUES.billingUsage, { policy: "singleton", retryLimit: 2, deleteAfterSeconds: 7 * 86_400 });
  await boss.createQueue(QUEUES.zatca, {
    policy: "singleton",
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    deadLetter: QUEUES.deadLetter,
    deleteAfterSeconds: 7 * 86_400,
  });
  await boss.createQueue(QUEUES.billingDocument, {
    retryLimit: 5,
    retryDelay: 30,
    retryBackoff: true,
    deadLetter: QUEUES.deadLetter,
    deleteAfterSeconds: 7 * 86_400,
  });

  await boss.createQueue(QUEUES.filesCleanup, { policy: "singleton", retryLimit: 2, deleteAfterSeconds: 7 * 86_400 });
  await boss.createQueue(QUEUES.tenantPurge, { policy: "singleton", retryLimit: 0, deleteAfterSeconds: 30 * 86_400 });

  await boss.schedule(QUEUES.billingTick, "5 * * * *", null, { tz: SYSTEM_TZ });
  await boss.schedule(QUEUES.filesCleanup, "15 3 * * *", null, { tz: SYSTEM_TZ });
  await boss.schedule(QUEUES.tenantPurge, "45 3 * * *", null, { tz: SYSTEM_TZ });
  await boss.schedule(QUEUES.billingUsage, "30 0 * * *", null, { tz: SYSTEM_TZ });
  // A sweep as well as the outbox trigger, so documents waiting on an outage are retried.
  await boss.schedule(QUEUES.zatca, "*/10 * * * *", null, { tz: SYSTEM_TZ });

  await boss.work(QUEUES.billingTick, async () => {
    const summary = await billing.tick();
    log(summary.errors.length > 0 ? "error" : "info", "billing tick", {
      checked: summary.checked,
      actions: summary.actions,
      errors: summary.errors,
    });
  });
  await boss.work(QUEUES.billingUsage, async () => {
    log("info", "usage snapshots", { tenants: await billing.snapshotUsage() });
  });
  await boss.work(QUEUES.filesCleanup, async () => {
    const summary = await cleanupFiles(db, storage);
    log(summary.failed > 0 ? "error" : "info", "files cleanup", summary);
  });
  await boss.work(QUEUES.tenantPurge, async () => {
    const summary = await purgeDueTenants(db, storage);
    if (summary.purged.length > 0 || summary.failed.length > 0)
      log(summary.failed.length > 0 ? "error" : "info", "tenant purge", summary);
  });
  await boss.work(QUEUES.zatca, { pollingIntervalSeconds: 2 }, async () => {
    for (let i = 0; i < ZATCA_BATCH; i++) {
      const outcome = await zatca.processNext();
      if (outcome.kind === "idle" || outcome.kind === "not_configured") return;
      log(outcome.kind === "cleared" ? "info" : "error", `zatca ${outcome.kind}`, outcome);
      // Leave the rest for the next sweep; the outage may last a while.
      if (outcome.kind === "retry_later") return;
    }
  });
  await boss.work<{ outboxId: string }>(QUEUES.billingDocument, { pollingIntervalSeconds: 2 }, async (jobs) => {
    for (const job of jobs) {
      const result = await handleDocumentCleared(db, storage, getBrowser, env.APP_URL, job.data.outboxId);
      log("info", `invoice pdf ${result}`, { outboxId: job.data.outboxId });
    }
  });

  return async () => {
    if (browser) await (await browser).close();
    await db.$disconnect();
  };
}
