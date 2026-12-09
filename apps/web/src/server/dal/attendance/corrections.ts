import "server-only";
import { planDay } from "@dmhr/attendance";
import { instantAt, parseClock } from "@dmhr/business-logic";
import type { DbClient, Prisma, Tx } from "@dmhr/database";
import { type CorrectionInput, DOCUMENT_MAX_BYTES, DOCUMENT_TYPES } from "@dmhr/validation";
import { audit } from "../../audit";
import { type TenantContext, inTenant } from "../../context";
import { DomainError } from "../../result";
import { day, iso, todayOf } from "../employees/access";
import { fullNameAr, fullNameEn } from "../employees/employees";
import { activateFile, createPendingFile, presignUpload, verifyPendingFile } from "../files";
import { isUniqueViolation } from "../organization/scope";
import {
  type SubjectDetail,
  cancelInstance,
  ensureDefaultDefinition,
  managerThenHrSteps,
  registerSubject,
  startWorkflow,
} from "../workflow";
import { assertNotLocked, recalculate, selfEmployeeId } from "./access";

/**
 * Correction requests (MODULES G): an employee asks for a day's punches to be what they say,
 * with a reason and an optional file, through the workflow (D51: manager, then HR). On
 * approval the day's punches are voided and replaced by the requested ones, and the day is
 * recalculated. A payroll-locked day can't be corrected here (adjustments arrive with payroll).
 */

export const CORRECTION_SUBJECT = "attendance_correction";

type RequestedEvent = { type: "check_in" | "check_out" | "break_start" | "break_end"; time: string; nextDay: boolean };

export async function requestCorrectionUpload(
  db: DbClient,
  ctx: TenantContext,
  input: { fileName: string; contentType: string; size: number },
): Promise<{ fileId: string; uploadUrl: string }> {
  selfEmployeeId(ctx, "self.attendance.correction");
  if (!(DOCUMENT_TYPES as readonly string[]).includes(input.contentType))
    throw new DomainError("BUSINESS_RULE", "errors.files.documentMismatch");
  if (input.size <= 0 || input.size > DOCUMENT_MAX_BYTES)
    throw new DomainError("BUSINESS_RULE", "errors.files.tooLarge");
  const file = await inTenant(db, ctx, (tx) =>
    createPendingFile(tx, ctx, {
      area: "attachments",
      purpose: "attendance_correction",
      fileName: input.fileName,
      contentType: input.contentType,
      size: input.size,
    }),
  );
  return { fileId: file.id, uploadUrl: await presignUpload(file, input.contentType, input.size) };
}

/** The requested punches as instants on the work date's clock; none may be in the future. */
function instantsOf(events: readonly RequestedEvent[], workDate: string, timeZone: string, now: Date) {
  return events.map((e) => {
    const at = instantAt(workDate, parseClock(e.time) + (e.nextDay ? 1_440 : 0), timeZone);
    if (at.getTime() > now.getTime())
      throw new DomainError("VALIDATION", undefined, undefined, { events: ["errors.attendance.futurePunch"] });
    return { type: e.type, at };
  });
}

export async function submitCorrection(
  db: DbClient,
  ctx: TenantContext,
  input: CorrectionInput,
): Promise<{ correctionId: string; status: "pending" | "applied" }> {
  const employeeId = selfEmployeeId(ctx, "self.attendance.correction");
  if (input.workDate > todayOf(ctx))
    throw new DomainError("VALIDATION", undefined, undefined, { workDate: ["errors.attendance.futureDate"] });
  const file = input.attachmentFileId
    ? await verifyPendingFile(db, ctx, {
        fileId: input.attachmentFileId,
        purpose: "attendance_correction",
        maxBytes: DOCUMENT_MAX_BYTES,
      })
    : null;
  return inTenant(db, ctx, async (tx) => {
    const plan = await planDay(tx, ctx.tenantId, employeeId, input.workDate);
    if (!plan.employed || !plan.companyId) throw new DomainError("BUSINESS_RULE", "errors.attendance.notEmployed");
    await assertNotLocked(tx, ctx.tenantId, employeeId, input.workDate, input.workDate);
    instantsOf(input.events, input.workDate, plan.timeZone, ctx.now());
    if (file) await activateFile(tx, ctx, file.id);
    let correctionId: string;
    try {
      ({ id: correctionId } = await tx.attendanceCorrection.create({
        data: {
          tenantId: ctx.tenantId,
          employeeId,
          workDate: day(input.workDate),
          requestedEvents: input.events as unknown as Prisma.InputJsonValue,
          reason: input.reason,
          attachmentFileId: file?.id ?? null,
          requestedBy: ctx.membershipId,
        },
        select: { id: true },
      }));
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("CONFLICT", "errors.attendance.correctionPending");
      throw error;
    }
    await ensureDefaultDefinition(tx, ctx, {
      subjectType: CORRECTION_SUBJECT,
      nameAr: "تصحيح الحضور",
      nameEn: "Attendance correction",
      steps: await managerThenHrSteps(tx, ctx.tenantId),
    });
    const started = await startWorkflow(tx, ctx, {
      subjectType: CORRECTION_SUBJECT,
      subjectId: correctionId,
      attrs: { companyId: plan.companyId, branchId: plan.branchId },
      employeeId,
      companyId: plan.companyId,
    });
    await tx.attendanceCorrection.update({
      where: { id: correctionId },
      data: { workflowInstanceId: started.instanceId },
    });
    await audit(tx, ctx, {
      action: "attendance.correction_submit",
      entityType: "employee",
      entityId: employeeId,
      changes: {
        correctionId,
        workDate: input.workDate,
        events: input.events.map((e) => `${e.type}@${e.time}${e.nextDay ? "+1" : ""}`).join(", "),
      },
    });
    if (started.status === "approved") {
      await applyCorrection(tx, ctx, correctionId);
      return { correctionId, status: "applied" };
    }
    return { correctionId, status: "pending" };
  });
}

/** Approved: the day's punches become the requested ones (in the approver's transaction). */
async function applyCorrection(tx: Tx, ctx: TenantContext, correctionId: string): Promise<void> {
  const c = await tx.attendanceCorrection.findFirst({ where: { tenantId: ctx.tenantId, id: correctionId } });
  if (!c || c.status !== "pending") return;
  const workDate = iso(c.workDate);
  await assertNotLocked(tx, ctx.tenantId, c.employeeId, workDate, workDate);
  const plan = await planDay(tx, ctx.tenantId, c.employeeId, workDate);
  const events = instantsOf(c.requestedEvents as RequestedEvent[], workDate, plan.timeZone, ctx.now());
  const now = ctx.now();
  const voided = await tx.attendanceEvent.updateMany({
    where: { tenantId: ctx.tenantId, employeeId: c.employeeId, workDate: c.workDate, voidedAt: null },
    data: { voidedAt: now, voidedBy: ctx.userId, voidReason: c.reason },
  });
  await tx.attendanceEvent.createMany({
    data: events.map((e) => ({
      tenantId: ctx.tenantId,
      employeeId: c.employeeId,
      workDate: c.workDate,
      type: e.type,
      occurredAt: e.at,
      method: "correction" as const,
      branchId: plan.branchId,
      correctionId: c.id,
      recordedBy: ctx.userId,
    })),
  });
  await tx.attendanceCorrection.update({
    where: { id: c.id },
    data: { status: "approved", appliedAt: now, version: { increment: 1 } },
  });
  await audit(tx, ctx, {
    action: "attendance.correction_apply",
    entityType: "employee",
    entityId: c.employeeId,
    changes: { correctionId: c.id, workDate, voided: voided.count, added: events.length },
  });
  await recalculate(tx, ctx, c.employeeId, workDate, workDate);
}

registerSubject(CORRECTION_SUBJECT, {
  linkPath: () => "/me/attendance",
  describe: async (tx, ctx, correctionId): Promise<SubjectDetail[]> => {
    const c = await tx.attendanceCorrection.findFirst({
      where: { tenantId: ctx.tenantId, id: correctionId },
      include: {
        employee: {
          select: {
            employeeNumber: true,
            firstNameAr: true,
            fatherNameAr: true,
            grandfatherNameAr: true,
            familyNameAr: true,
            firstNameEn: true,
            fatherNameEn: true,
            grandfatherNameEn: true,
            familyNameEn: true,
          },
        },
        attachment: { select: { originalName: true } },
      },
    });
    if (!c) return [];
    const workDate = iso(c.workDate);
    const current = await tx.attendanceEvent.findMany({
      where: {
        tenantId: ctx.tenantId,
        employeeId: c.employeeId,
        workDate: c.workDate,
        voidedAt: null,
        correctionId: { not: c.id },
      },
      orderBy: { occurredAt: "asc" },
      select: { type: true, occurredAt: true },
    });
    const plan = await planDay(tx, ctx.tenantId, c.employeeId, workDate);
    const clock = (d: Date) =>
      new Intl.DateTimeFormat("en-GB", {
        timeZone: plan.timeZone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(d);
    const e = c.employee;
    return [
      {
        label: "employees.fields.employee",
        value: `${e.employeeNumber} · ${fullNameAr(e)} · ${fullNameEn(e)}`,
        kind: "text",
      },
      { label: "attendance.corrections.workDate", value: workDate, kind: "date" },
      {
        label: "attendance.corrections.recorded",
        value:
          current.length > 0
            ? current.map((x) => `${x.type.replace("_", " ")} ${clock(x.occurredAt)}`).join("\n")
            : null,
        kind: "text",
      },
      {
        label: "attendance.corrections.requested",
        value: (c.requestedEvents as RequestedEvent[])
          .map((x) => `${x.type.replace("_", " ")} ${x.time}${x.nextDay ? " (+1)" : ""}`)
          .join("\n"),
        kind: "text",
      },
      { label: "attendance.corrections.reason", value: c.reason, kind: "text" },
      { label: "attendance.corrections.attachment", value: c.attachment?.originalName ?? null, kind: "text" },
    ];
  },
  attachment: async (tx, ctx, correctionId) => {
    const c = await tx.attendanceCorrection.findFirst({
      where: { tenantId: ctx.tenantId, id: correctionId },
      select: { attachment: { select: { storageKey: true, mimeType: true, originalName: true, state: true } } },
    });
    const f = c?.attachment;
    return f && f.state === "active"
      ? { storageKey: f.storageKey, mimeType: f.mimeType, originalName: f.originalName }
      : null;
  },
  onFinished: async (tx, ctx, finished) => {
    if (finished.status === "approved") return applyCorrection(tx, ctx, finished.subjectId);
    if (finished.status === "changes_requested") return;
    await tx.attendanceCorrection.updateMany({
      where: { tenantId: ctx.tenantId, id: finished.subjectId, status: "pending" },
      data: { status: finished.status, version: { increment: 1 } },
    });
  },
});

export type CorrectionView = {
  id: string;
  workDate: string;
  events: RequestedEvent[];
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  instanceId: string | null;
  createdAt: Date;
};

/** The member's own correction requests, newest first. */
export async function myCorrections(db: DbClient, ctx: TenantContext): Promise<CorrectionView[]> {
  const employeeId = selfEmployeeId(ctx, "self.attendance.view");
  const rows = await inTenant(db, ctx, (tx) =>
    tx.attendanceCorrection.findMany({
      where: { tenantId: ctx.tenantId, employeeId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  );
  return rows.map((c) => ({
    id: c.id,
    workDate: iso(c.workDate),
    events: c.requestedEvents as RequestedEvent[],
    reason: c.reason,
    status: c.status,
    instanceId: c.workflowInstanceId,
    createdAt: c.createdAt,
  }));
}

/** The requester withdraws a pending correction (the workflow's cancel). */
export async function cancelCorrection(db: DbClient, ctx: TenantContext, correctionId: string): Promise<void> {
  const employeeId = selfEmployeeId(ctx, "self.attendance.correction");
  const c = await inTenant(db, ctx, (tx) =>
    tx.attendanceCorrection.findFirst({ where: { tenantId: ctx.tenantId, id: correctionId, employeeId } }),
  );
  if (!c || !c.workflowInstanceId) throw new DomainError("NOT_FOUND");
  if (c.status !== "pending") throw new DomainError("CONFLICT");
  await cancelInstance(db, ctx, { instanceId: c.workflowInstanceId });
}
