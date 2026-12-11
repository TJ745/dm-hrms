import { type DbClient, createClient, uuidv7 } from "@dmhr/database";
import { type Storage, createStorage, objectKey } from "@dmhr/storage";
import type { PgBoss } from "pg-boss";
import type { Browser } from "playwright-core";
import { z } from "zod";
import type { WorkerEnv } from "../env";
import { log } from "../log";
import { launchPdfBrowser, renderPdf } from "../pdf/render";
import { QUEUES } from "../queues";
import { type StatementView, statementHtml } from "./statement-html";

const payload = z.object({ tenantId: z.uuid(), settlementId: z.uuid() });
const iso = (d: Date) => d.toISOString().slice(0, 10);
const fix = (v: { toString(): string }) => Number(v.toString()).toFixed(2);

type Inputs = Record<string, unknown>;

/** What a line was calculated from, in both languages (MODULES L: every line keeps its inputs). */
export function lineDetail(kind: string, i: Inputs): [string, string] {
  switch (kind) {
    case "unpaid_salary": {
      const months = (i.months as { period: string; gross: string; deductions: string }[] | undefined) ?? [];
      return [
        months.map((m) => `${m.period}: إجمالي ${m.gross}، استقطاعات ${m.deductions}`).join(" · "),
        months.map((m) => `${m.period}: gross ${m.gross}, deductions ${m.deductions}`).join(" · "),
      ];
    }
    case "eos":
      return [
        `المكافأة الكاملة ${i.fullAward} × المعامل ${Number(i.factor).toFixed(4)}`,
        `Full award ${i.fullAward} × factor ${Number(i.factor).toFixed(4)}`,
      ];
    case "leave_encashment":
      return [
        `${Number(i.unusedDays).toFixed(2)} يوم × ${i.base} ÷ ${i.divisor}`,
        `${Number(i.unusedDays).toFixed(2)} days × ${i.base} ÷ ${i.divisor}`,
      ];
    case "notice_compensation":
      return i.by
        ? [
            `${i.unservedDays} يوم غير مقضي من ${i.requiredDays} × ${i.wage} ÷ 30`,
            `${i.unservedDays} of ${i.requiredDays} notice days not served × ${i.wage} ÷ 30`,
          ]
        : ["", ""];
    case "loan_recovery": {
      const loans = (i.loans as { nameAr: string; nameEn: string; balance: string }[] | undefined) ?? [];
      return [
        loans.map((l) => `${l.nameAr}: ${l.balance}`).join(" · "),
        loans.map((l) => `${l.nameEn}: ${l.balance}`).join(" · "),
      ];
    }
    default:
      return ["", ""];
  }
}

/**
 * Outbox `settlement.statement`: a locked settlement's bilingual statement PDF, stored privately
 * and linked to the settlement. A settlement that already has one is skipped.
 */
export async function handleStatement(
  db: DbClient,
  storage: Storage,
  browser: () => Promise<Browser>,
  outboxId: string,
): Promise<{ rendered: boolean }> {
  const event = await db.outboxEvent.findUnique({ where: { id: outboxId }, select: { payload: true } });
  if (!event) return { rendered: false };
  const { tenantId, settlementId } = payload.parse(event.payload);
  const s = await db.finalSettlement.findFirst({
    where: { tenantId, id: settlementId },
    include: {
      employee: true,
      company: { select: { nameAr: true, nameEn: true } },
      rules: { include: { ruleSet: { select: { nameAr: true, nameEn: true } } } },
      lines: { orderBy: { position: "asc" } },
    },
  });
  if (!s || s.statementFileId || !["locked", "paid"].includes(s.status)) return { rendered: false };
  const snap = s.exitSnapshot as {
    hireDate: string;
    noticeGivenOn: string | null;
    lastWorkingDay: string;
    exitType: string;
  };
  const view: StatementView = {
    companyNameAr: s.company.nameAr,
    companyNameEn: s.company.nameEn,
    employeeNumber: s.employee.employeeNumber,
    nameAr: `${s.employee.firstNameAr} ${s.employee.familyNameAr}`,
    nameEn: `${s.employee.firstNameEn} ${s.employee.familyNameEn}`,
    hireDate: snap.hireDate,
    noticeGivenOn: snap.noticeGivenOn,
    lastWorkingDay: snap.lastWorkingDay,
    exitType: snap.exitType,
    art87: s.art87,
    service: {
      years: s.serviceY,
      months: s.serviceM,
      days: s.serviceD,
      serviceYears: Number(s.serviceYears.toString()).toFixed(4),
      excludedDays: s.excludedDays,
    },
    eosWage: fix(s.eosWage),
    ruleSetAr: s.rules.ruleSet.nameAr,
    ruleSetEn: s.rules.ruleSet.nameEn,
    lines: s.lines.map((l) => {
      const [detailAr, detailEn] = lineDetail(l.kind, l.inputs as Inputs);
      return {
        kind: l.kind,
        description: l.description,
        amount: fix(l.amount),
        calculatedAmount: fix(l.calculatedAmount),
        overrideReason: l.overrideReason,
        detailAr,
        detailEn,
      };
    }),
    total: fix(s.total),
    lockedOn: s.lockedAt ? iso(s.lockedAt) : "",
  };
  const pdf = await renderPdf(await browser(), statementHtml(view));
  const fileId = uuidv7();
  const key = objectKey(tenantId, "statements", fileId);
  await storage.put(key, pdf, "application/pdf");
  await db.$transaction(async (tx) => {
    await tx.fileObject.create({
      data: {
        id: fileId,
        tenantId,
        storageKey: key,
        originalName: `final-settlement-${s.employee.employeeNumber.replace(/[^A-Za-z0-9_-]/g, "")}.pdf`,
        mimeType: "application/pdf",
        sizeBytes: pdf.byteLength,
        purpose: "settlement_statement",
        state: "active",
        confirmedAt: new Date(),
      },
    });
    await tx.finalSettlement.updateMany({
      where: { tenantId, id: s.id, statementFileId: null },
      data: { statementFileId: fileId },
    });
  });
  return { rendered: true };
}

/** Final settlement jobs (Phase 12): the statement PDF, from the outbox. */
export async function startSettlements(boss: PgBoss, env: WorkerEnv): Promise<() => Promise<void>> {
  const db = createClient({
    connectionString: env.DATABASE_URL_PLATFORM,
    applicationName: "dmhr-worker-settlements",
    max: 2,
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
  await boss.createQueue(QUEUES.settlementStatement, {
    retryLimit: 5,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 600,
    deadLetter: QUEUES.deadLetter,
    deleteAfterSeconds: 7 * 86_400,
  });
  await boss.work<{ outboxId: string }>(QUEUES.settlementStatement, { pollingIntervalSeconds: 2 }, async (jobs) => {
    for (const job of jobs) {
      const result = await handleStatement(db, storage, getBrowser, job.data.outboxId);
      log("info", "settlement statement", { outboxId: job.data.outboxId, rendered: result.rendered });
    }
  });
  return async () => {
    if (browser) await (await browser).close();
    await db.$disconnect();
  };
}
