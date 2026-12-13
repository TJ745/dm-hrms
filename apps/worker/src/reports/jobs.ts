import { type DbClient, type Tx, createClient, uuidv7 } from "@dmhr/database";
import { type Entitlements, loadEntitlements } from "@dmhr/billing";
import { type ModuleCode, hasPermission } from "@dmhr/permissions";
import { loadAccess } from "@dmhr/workflows/db";
import {
  EXPORT_TTL_DAYS,
  type ExportMeta,
  type Locale,
  type ReportDefinition,
  labelOf,
  mayRun,
  paramsSchema,
  reportByCode,
  reportHtml,
  reportXlsx,
  runReport,
} from "@dmhr/reports";
import { type Storage, createStorage, objectKey } from "@dmhr/storage";
import type { PgBoss } from "pg-boss";
import type { Browser } from "playwright-core";
import { z } from "zod";
import type { WorkerEnv } from "../env";
import { log } from "../log";
import { pdfFontCss } from "../pdf/fonts";
import { launchPdfBrowser, renderPdf } from "../pdf/render";
import { QUEUES, SYSTEM_TZ } from "../queues";

const payload = z.object({ tenantId: z.uuid(), exportId: z.uuid() });

/** Tenants whose members may use the app (a suspended or cancelled workspace is restricted, PRD §3.3). */
const OPEN_TENANT = ["trialing", "active", "past_due"];
/** A report export can take a while: longer than a request's transaction. */
const EXPORT_TX = { isolationLevel: "ReadCommitted", maxWait: 10_000, timeout: 180_000 } as const;

const today = (now: Date) => new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);

/**
 * A transaction as the member: the app role with the tenant and user set, so row-level security
 * applies exactly as in the member's own requests (Phase 16: the worker never widens access).
 */
function asMember<T>(db: DbClient, tenantId: string, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true), set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  }, EXPORT_TX);
}

type Outcome = "built" | "failed" | "skipped";

/**
 * Builds a report export (D79): checks again that the member may export and run the report,
 * runs it as them, stores the file privately, marks it ready for 7 days and notifies them.
 * A request that can't be honoured is marked failed and the member is told.
 */
export async function handleExport(
  platform: DbClient,
  app: DbClient,
  storage: Storage,
  browser: () => Promise<Browser>,
  outboxId: string,
  now = () => new Date(),
): Promise<Outcome> {
  const event = await platform.outboxEvent.findUnique({ where: { id: outboxId }, select: { payload: true } });
  if (!event) return "skipped";
  const { tenantId, exportId } = payload.parse(event.payload);
  const job = await platform.reportExport.findFirst({
    where: { tenantId, id: exportId },
    select: { status: true, membership: { select: { userId: true } } },
  });
  if (!job || job.status !== "queued") return "skipped";
  const userId = job.membership.userId;

  const claimed = await asMember(app, tenantId, userId, (tx) =>
    tx.reportExport.updateMany({
      where: { tenantId, id: exportId, status: "queued" },
      data: { status: "running", startedAt: now() },
    }),
  );
  if (claimed.count === 0) return "skipped";

  let def: ReportDefinition | null = null;
  try {
    const built = await asMember(app, tenantId, userId, async (tx) => {
      const e = await tx.reportExport.findFirstOrThrow({
        where: { tenantId, id: exportId },
        include: { membership: true, tenant: { select: { status: true } } },
      });
      const locale: Locale = e.locale === "en" ? "en" : "ar";
      def = reportByCode(e.reportCode);
      const m = e.membership;
      if (!def || m.status !== "active" || m.isSupportGrant || !OPEN_TENANT.includes(e.tenant.status))
        throw new ExportRefused("access");
      const entitlements: Entitlements | null = await loadEntitlements(tx, tenantId);
      const modules: ModuleCode[] = ["core", ...(entitlements ? [...entitlements.features] : [])] as ModuleCode[];
      const access = await loadAccess(tx, m.id, m.employeeId, modules);
      if (!hasPermission(access, "report.export") || !mayRun(access, def)) throw new ExportRefused("access");
      const params = paramsSchema.parse(e.params);
      const result = await runReport(tx, { tenantId, access, locale, today: today(now()), def, params });
      const company = params.companyId
        ? await tx.company.findFirst({
            where: { tenantId, id: params.companyId },
            select: { nameAr: true, nameEn: true },
          })
        : null;
      const meta: ExportMeta = {
        title: def.title,
        companyName: company ? (locale === "ar" ? company.nameAr : company.nameEn) : null,
        filters: filterLines(def, params, locale),
        generatedAt: now(),
        locale,
      };
      return { format: e.format, result, meta, code: def.code };
    });

    const body =
      built.format === "xlsx"
        ? await reportXlsx(built.result, built.meta)
        : await renderPdf(await browser(), reportHtml(built.result, built.meta, pdfFontCss()));
    const fileId = uuidv7();
    const key = objectKey(tenantId, "exports", fileId);
    const mime =
      built.format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf";
    await storage.put(key, body, mime);
    const finished = now();
    await asMember(app, tenantId, userId, async (tx) => {
      await tx.fileObject.create({
        data: {
          id: fileId,
          tenantId,
          storageKey: key,
          originalName: `${built.code.replace(".", "-")}-${today(finished)}.${built.format}`,
          mimeType: mime,
          sizeBytes: body.byteLength,
          purpose: "report_export",
          state: "active",
          uploadedBy: userId,
          confirmedAt: finished,
        },
      });
      const e = await tx.reportExport.update({
        where: { id: exportId },
        data: {
          status: "ready",
          fileId,
          rowCount: built.result.rows.length,
          finishedAt: finished,
          expiresAt: new Date(finished.getTime() + EXPORT_TTL_DAYS * 86_400_000),
        },
        select: { membershipId: true },
      });
      await notify(tx, tenantId, e.membershipId, userId, exportId, "reports.exportReady", def!);
    });
    return "built";
  } catch (error) {
    const reason = error instanceof ExportRefused ? error.message : "error";
    if (!(error instanceof ExportRefused))
      log("error", "report export failed", {
        tenantId,
        exportId,
        error: error instanceof Error ? error.message : String(error),
      });
    await asMember(app, tenantId, userId, async (tx) => {
      const e = await tx.reportExport.update({
        where: { id: exportId },
        data: { status: "failed", error: reason, finishedAt: now() },
        select: { membershipId: true, reportCode: true },
      });
      const d = def ?? reportByCode(e.reportCode);
      if (d) await notify(tx, tenantId, e.membershipId, userId, exportId, "reports.exportFailed", d);
    });
    return "failed";
  }
}

class ExportRefused extends Error {}

/** The filters an export was made with, written into the file. */
function filterLines(def: ReportDefinition, p: { from: string; to: string }, locale: Locale): string[] {
  if (def.period === "now") return [];
  if (def.period === "asOf") return [`${locale === "ar" ? "في تاريخ" : "As of"}: ${p.to}`];
  return [`${locale === "ar" ? "الفترة" : "Period"}: ${p.from} – ${p.to}`];
}

/** In-app notification (category reports: in-app and push, D79) and its realtime nudge. */
async function notify(
  tx: Tx,
  tenantId: string,
  membershipId: string,
  userId: string,
  exportId: string,
  eventCode: string,
  def: ReportDefinition,
) {
  const n = await tx.notification.create({
    data: {
      tenantId,
      recipientMembershipId: membershipId,
      category: "reports",
      eventCode,
      params: { reportAr: labelOf(def.title, "ar"), reportEn: labelOf(def.title, "en") },
      entityType: "report_export",
      entityId: exportId,
      linkPath: "/reports",
    },
    select: { id: true },
  });
  await tx.outboxEvent.createMany({
    data: [{ tenantId, type: "notification.created", payload: { notificationId: n.id, userId, membershipId } }],
  });
}

/**
 * The hourly expiry (D79): ready exports past their 7 days become expired and their files are
 * marked deleted; the daily files cleanup removes the stored objects. Runs as the platform role.
 */
export async function expireExports(platform: DbClient, now = new Date()): Promise<number> {
  const due = await platform.reportExport.findMany({
    where: { status: "ready", expiresAt: { lte: now } },
    select: { id: true, fileId: true },
    take: 1_000,
  });
  if (due.length === 0) return 0;
  await platform.reportExport.updateMany({
    where: { id: { in: due.map((d) => d.id) }, status: "ready" },
    data: { status: "expired" },
  });
  const files = due.map((d) => d.fileId).filter((id): id is string => id !== null);
  if (files.length > 0)
    await platform.fileObject.updateMany({
      where: { id: { in: files }, state: "active" },
      data: { state: "deleted", deletedAt: now },
    });
  return due.length;
}

/** Report exports (Phase 16): building files from the outbox and the hourly expiry. */
export async function startReports(boss: PgBoss, env: WorkerEnv): Promise<() => Promise<void>> {
  const platform = createClient({
    connectionString: env.DATABASE_URL_PLATFORM,
    applicationName: "dmhr-worker-reports",
    max: 2,
  });
  const app = createClient({ connectionString: env.DATABASE_URL_APP, applicationName: "dmhr-worker-exports", max: 2 });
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
  for (const name of [QUEUES.exportBuild, QUEUES.exportExpire]) {
    await boss.createQueue(name, {
      retryLimit: 3,
      retryDelay: 30,
      retryBackoff: true,
      expireInSeconds: 600,
      deadLetter: QUEUES.deadLetter,
      deleteAfterSeconds: 7 * 86_400,
    });
  }
  await boss.schedule(QUEUES.exportExpire, "25 * * * *", null, { tz: SYSTEM_TZ });
  await boss.work<{ outboxId: string }>(QUEUES.exportBuild, { pollingIntervalSeconds: 2 }, async (jobs) => {
    for (const job of jobs) {
      const outcome = await handleExport(platform, app, storage, getBrowser, job.data.outboxId);
      log("info", "report export", { outcome });
    }
  });
  await boss.work(QUEUES.exportExpire, async () => {
    const expired = await expireExports(platform);
    if (expired > 0) log("info", "report exports expired", { expired });
  });
  return async () => {
    if (browser) await (await browser).close().catch(() => undefined);
    await Promise.all([platform.$disconnect(), app.$disconnect()]);
  };
}
