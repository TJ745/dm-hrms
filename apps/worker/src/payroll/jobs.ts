import { calculateRun } from "@dmhr/attendance";
import { type DbClient, type Tx, createClient, uuidv7 } from "@dmhr/database";
import { type Storage, createStorage, objectKey } from "@dmhr/storage";
import type { PgBoss } from "pg-boss";
import type { Browser } from "playwright-core";
import { z } from "zod";
import type { WorkerEnv } from "../env";
import { log } from "../log";
import { launchPdfBrowser, renderPdf } from "../pdf/render";
import { QUEUES } from "../queues";
import { payslipHtml } from "./payslip-html";

const payload = z.object({ tenantId: z.uuid(), runId: z.uuid() });

/** Long batches: a run's employees are calculated 100 to a transaction (engine PAYROLL_BATCH). */
const TX_OPTIONS = { timeout: 300_000, maxWait: 30_000 };

async function eventOf(db: DbClient, outboxId: string) {
  const event = await db.outboxEvent.findUnique({ where: { id: outboxId }, select: { payload: true } });
  return event ? payload.parse(event.payload) : null;
}

/** Outbox `payroll.calculate`: calculate a run the payroll officer queued (CALCULATIONS §7.2). */
export async function handleCalculate(db: DbClient, outboxId: string) {
  const event = await eventOf(db, outboxId);
  if (!event) return { status: "skipped" as const, employees: 0 };
  return calculateRun(
    <T>(fn: (tx: Tx) => Promise<T>) => db.$transaction((tx) => fn(tx as Tx), TX_OPTIONS),
    event.tenantId,
    event.runId,
  );
}

/**
 * Outbox `payroll.payslips`: a locked run's payslips as bilingual PDFs, stored privately and
 * linked to each payslip. Payslips that already have a PDF are skipped, so a retry finishes the
 * rest without duplicates.
 */
export async function handlePayslips(
  db: DbClient,
  storage: Storage,
  browser: () => Promise<Browser>,
  outboxId: string,
) {
  const event = await eventOf(db, outboxId);
  if (!event) return { rendered: 0 };
  const { tenantId, runId } = event;
  const run = await db.payrollRun.findFirst({
    where: { tenantId, id: runId },
    include: { period: true, company: { select: { nameAr: true, nameEn: true } } },
  });
  if (!run || !["locked", "paid"].includes(run.status)) return { rendered: 0 };
  const period = `${run.period.year}-${String(run.period.month).padStart(2, "0")}`;
  const slips = await db.payslip.findMany({
    where: { tenantId, runId, fileId: null },
    include: { runEmployee: { include: { lines: { orderBy: { position: "asc" } } } } },
  });
  let rendered = 0;
  for (const slip of slips) {
    const re = slip.runEmployee;
    const html = payslipHtml({
      companyNameAr: run.company.nameAr,
      companyNameEn: run.company.nameEn,
      period,
      offCycle: run.type === "off_cycle",
      employeeNumber: re.employeeNumber,
      nameAr: re.nameAr,
      nameEn: re.nameEn,
      lines: re.lines
        .filter((l) => l.lineType !== "employer_cost")
        .map((l) => ({
          lineType: l.lineType as "earning" | "deduction",
          labelAr: l.labelAr,
          labelEn: l.labelEn,
          quantity: l.quantity ? l.quantity.toFixed(2) : null,
          amount: l.amount.toFixed(2),
        })),
      gross: re.gross.toFixed(2),
      deductions: re.totalDeductions.toFixed(2),
      net: re.net.toFixed(2),
    });
    const pdf = await renderPdf(await browser(), html);
    const fileId = uuidv7();
    const key = objectKey(tenantId, "payslips", fileId);
    await storage.put(key, pdf, "application/pdf");
    await db.$transaction(async (tx) => {
      await tx.fileObject.create({
        data: {
          id: fileId,
          tenantId,
          storageKey: key,
          originalName: `payslip-${period}-${re.employeeNumber.replace(/[^A-Za-z0-9_-]/g, "")}.pdf`,
          mimeType: "application/pdf",
          sizeBytes: pdf.byteLength,
          purpose: "payslip",
          state: "active",
          confirmedAt: new Date(),
        },
      });
      await tx.payslip.updateMany({ where: { tenantId, id: slip.id, fileId: null }, data: { fileId } });
    });
    rendered += 1;
  }
  return { rendered };
}

/** Payroll jobs (Phase 11): run calculation and payslip PDFs, both from the outbox. */
export async function startPayroll(boss: PgBoss, env: WorkerEnv): Promise<() => Promise<void>> {
  const db = createClient({
    connectionString: env.DATABASE_URL_PLATFORM,
    applicationName: "dmhr-worker-payroll",
    max: 3,
  });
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

  // A failed calculation marks the run (stale or draft, with an error) and isn't retried:
  // the payroll officer reviews and asks again.
  await boss.createQueue(QUEUES.payrollCalculate, {
    retryLimit: 0,
    expireInSeconds: 3_600,
    deadLetter: QUEUES.deadLetter,
    deleteAfterSeconds: 7 * 86_400,
  });
  await boss.createQueue(QUEUES.payslips, {
    retryLimit: 5,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 3_600,
    deadLetter: QUEUES.deadLetter,
    deleteAfterSeconds: 7 * 86_400,
  });
  await boss.work<{ outboxId: string }>(QUEUES.payrollCalculate, { pollingIntervalSeconds: 1 }, async (jobs) => {
    for (const job of jobs) {
      try {
        const result = await handleCalculate(db, job.data.outboxId);
        log("info", `payroll run ${result.status}`, { outboxId: job.data.outboxId, employees: result.employees });
      } catch (error) {
        log("error", "payroll calculation failed", {
          outboxId: job.data.outboxId,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    }
  });
  await boss.work<{ outboxId: string }>(QUEUES.payslips, { pollingIntervalSeconds: 2 }, async (jobs) => {
    for (const job of jobs) {
      const result = await handlePayslips(db, storage, getBrowser, job.data.outboxId);
      log("info", "payslip pdfs", { outboxId: job.data.outboxId, rendered: result.rendered });
    }
  });
  return async () => {
    if (browser) await (await browser).close();
    await db.$disconnect();
  };
}
