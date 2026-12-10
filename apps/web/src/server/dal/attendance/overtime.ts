import "server-only";
import { loadLeaveEmployee, lockBalances, planDay, postEntry, yearOf } from "@dmhr/attendance";
import { Decimal } from "@dmhr/business-logic";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import type { OvertimeRequestInput } from "@dmhr/validation";
import { audit } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { day, iso, listFilter, positionsSql, todayOf } from "../employees/access";
import { fullNameAr, fullNameEn } from "../employees/employees";
import {
  type SubjectDetail,
  ensureDefaultDefinition,
  managerThenHrSteps,
  registerSubject,
  startWorkflow,
} from "../workflow";
import { managedEmployee, readableEmployee, selfEmployeeId } from "./access";

/**
 * Overtime (CALCULATIONS §5.1, D50). The calculation keeps one record per day and kind with its
 * candidate minutes. A record is paid only once approved (Phase 11 reads approved minutes);
 * the approved amount is the candidate up to the limit asked for ahead, or up to the candidate
 * at approval. Approval follows D51: the manager, then HR.
 *
 * Compensation (D52): the employee chooses pay or time off in lieu when they ask or submit; HR
 * chooses when HR does. Approved time off is credited to the employee's compensatory-leave
 * balance (the company's active hourly leave type with a balance), one hour per approved
 * overtime hour, in the leave year of the approval date.
 */

type Compensation = "pay" | "time_off";

/** The company's compensatory-leave type: hourly, with a balance, active. */
async function compType(tx: Tx, tenantId: string, companyId: string) {
  return tx.leaveType.findFirst({
    where: { tenantId, companyId, unit: "hour", usesBalance: true, active: true },
    orderBy: [{ presetCode: { sort: "asc", nulls: "last" } }, { code: "asc" }],
    select: { id: true, code: true },
  });
}

/** Time off needs the leave module and a compensatory-leave type in the employee's company. */
async function assertTimeOff(tx: Tx, ctx: TenantContext, compensation: Compensation, companyId: string | null) {
  if (compensation !== "time_off") return;
  if (!ctx.access.enabledModules.has("leave") || !companyId || !(await compType(tx, ctx.tenantId, companyId)))
    throw new DomainError("VALIDATION", undefined, undefined, { compensation: ["errors.attendance.noTimeOff"] });
}

export const OVERTIME_SUBJECT = "overtime";

type OvertimeRow = Prisma.OvertimeRecordGetPayload<object>;

async function startApproval(
  tx: Tx,
  ctx: TenantContext,
  rec: OvertimeRow,
  companyId: string | null,
  branchId: string | null,
) {
  await ensureDefaultDefinition(tx, ctx, {
    subjectType: OVERTIME_SUBJECT,
    nameAr: "العمل الإضافي",
    nameEn: "Overtime",
    steps: await managerThenHrSteps(tx, ctx.tenantId),
  });
  const started = await startWorkflow(tx, ctx, {
    subjectType: OVERTIME_SUBJECT,
    subjectId: rec.id,
    attrs: { companyId, branchId, kind: rec.kind },
    employeeId: rec.employeeId,
    companyId,
  });
  await tx.overtimeRecord.update({
    where: { id: rec.id },
    data: { workflowInstanceId: started.instanceId, requestedBy: ctx.membershipId, version: { increment: 1 } },
  });
  if (started.status === "approved") await decide(tx, ctx, rec.id, "approved");
  return started;
}

/** Who may ask for an employee's overtime: the employee themself, or overtime.manage. */
async function overtimeActor(tx: Tx, ctx: TenantContext, employeeId: string | undefined) {
  if (!employeeId || employeeId === ctx.employeeId) {
    return { employeeId: selfEmployeeId(ctx, "self.attendance.correction") };
  }
  await managedEmployee(tx, ctx, employeeId, "overtime.manage");
  return { employeeId };
}

/** Asked for ahead of the day (pre-approval). */
export async function requestOvertime(
  db: DbClient,
  ctx: TenantContext,
  input: Omit<OvertimeRequestInput, "compensation"> & { compensation?: Compensation },
): Promise<{ overtimeId: string; status: "pending" | "approved" }> {
  return inTenant(db, ctx, async (tx) => {
    const { employeeId } = await overtimeActor(tx, ctx, input.employeeId);
    if (input.workDate < todayOf(ctx))
      throw new DomainError("VALIDATION", undefined, undefined, { workDate: ["errors.attendance.pastDate"] });
    const plan = await planDay(tx, ctx.tenantId, employeeId, input.workDate);
    if (!plan.employed || !plan.companyId) throw new DomainError("BUSINESS_RULE", "errors.attendance.notEmployed");
    if (!plan.settings.overtimeRequiresApproval)
      throw new DomainError("BUSINESS_RULE", "errors.attendance.overtimeNoApproval");
    const kind =
      plan.schedule.kind === "working"
        ? "workday"
        : plan.schedule.kind === "rest"
          ? "rest_day"
          : plan.schedule.kind === "holiday"
            ? "holiday"
            : null;
    if (!kind) throw new DomainError("BUSINESS_RULE", "errors.attendance.noSchedule");
    const compensation = input.compensation ?? "pay";
    await assertTimeOff(tx, ctx, compensation, plan.companyId);
    const existing = await tx.overtimeRecord.findFirst({
      where: { tenantId: ctx.tenantId, employeeId, workDate: day(input.workDate), kind },
    });
    if (existing && (existing.workflowInstanceId || existing.status !== "pending"))
      throw new DomainError("CONFLICT", "errors.attendance.overtimeAsked");
    const rec = existing
      ? await tx.overtimeRecord.update({
          where: { id: existing.id },
          data: { requestedMinutes: input.minutes, reason: input.reason, compensation, version: { increment: 1 } },
        })
      : await tx.overtimeRecord.create({
          data: {
            tenantId: ctx.tenantId,
            employeeId,
            workDate: day(input.workDate),
            kind,
            requestedMinutes: input.minutes,
            reason: input.reason,
            compensation,
          },
        });
    await audit(tx, ctx, {
      action: "overtime.request",
      entityType: "employee",
      entityId: employeeId,
      changes: { overtimeId: rec.id, workDate: input.workDate, kind, minutes: input.minutes, compensation },
    });
    const started = await startApproval(tx, ctx, rec, plan.companyId, plan.branchId);
    return { overtimeId: rec.id, status: started.status };
  });
}

/** Sends a calculated record for approval. */
export async function submitOvertime(
  db: DbClient,
  ctx: TenantContext,
  input: { overtimeId: string; reason: string | null; compensation?: Compensation },
): Promise<{ status: "pending" | "approved" }> {
  return inTenant(db, ctx, async (tx) => {
    const rec = await tx.overtimeRecord.findFirst({ where: { tenantId: ctx.tenantId, id: input.overtimeId } });
    if (!rec) throw new DomainError("NOT_FOUND");
    if (rec.employeeId === ctx.employeeId) selfEmployeeId(ctx, "self.attendance.correction");
    else await managedEmployee(tx, ctx, rec.employeeId, "overtime.manage");
    if (rec.status !== "pending" || rec.workflowInstanceId)
      throw new DomainError("CONFLICT", "errors.attendance.overtimeAsked");
    if (rec.candidateMinutes === 0) throw new DomainError("BUSINESS_RULE", "errors.attendance.noOvertime");
    const plan = await planDay(tx, ctx.tenantId, rec.employeeId, iso(rec.workDate));
    const compensation = input.compensation ?? "pay";
    await assertTimeOff(tx, ctx, compensation, plan.companyId);
    await tx.overtimeRecord.update({
      where: { id: rec.id },
      data: { compensation, ...(input.reason ? { reason: input.reason } : {}) },
    });
    await audit(tx, ctx, {
      action: "overtime.submit",
      entityType: "employee",
      entityId: rec.employeeId,
      changes: {
        overtimeId: rec.id,
        workDate: iso(rec.workDate),
        kind: rec.kind,
        candidate: rec.candidateMinutes,
        compensation,
      },
    });
    const started = await startApproval(tx, ctx, rec, plan.companyId, plan.branchId);
    return { status: started.status };
  });
}

async function decide(tx: Tx, ctx: TenantContext, overtimeId: string, status: "approved" | "rejected" | "cancelled") {
  const rec = await tx.overtimeRecord.findFirst({ where: { tenantId: ctx.tenantId, id: overtimeId } });
  if (!rec || rec.status !== "pending") return;
  if (status === "cancelled") {
    // Withdrawn: back to a calculated record, which goes away if there is nothing to pay.
    if (rec.candidateMinutes === 0) await tx.overtimeRecord.delete({ where: { id: rec.id } });
    else
      await tx.overtimeRecord.update({
        where: { id: rec.id },
        data: { workflowInstanceId: null, requestedMinutes: null, version: { increment: 1 } },
      });
    return;
  }
  const limit = status === "approved" ? (rec.requestedMinutes ?? rec.candidateMinutes) : null;
  const approved = status === "approved" ? Math.min(rec.candidateMinutes, limit!) : 0;
  const toil =
    status === "approved" && rec.compensation === "time_off" && approved > 0
      ? await creditTimeOff(tx, ctx, rec, approved)
      : null;
  await tx.overtimeRecord.update({
    where: { id: rec.id },
    data: {
      status,
      limitMinutes: limit,
      approvedMinutes: approved,
      decidedAt: ctx.now(),
      toilLedgerEntryId: toil,
      version: { increment: 1 },
    },
  });
  await audit(tx, ctx, {
    action: status === "approved" ? "overtime.approve" : "overtime.reject",
    entityType: "employee",
    entityId: rec.employeeId,
    changes: {
      overtimeId: rec.id,
      workDate: iso(rec.workDate),
      limit,
      approved,
      compensation: rec.compensation,
      ...(toil ? { timeOffHours: (approved / 60).toFixed(4) } : {}),
    },
  });
}

/** D52: approved minutes become hours of compensatory leave (an overtime_credit ledger entry). */
async function creditTimeOff(tx: Tx, ctx: TenantContext, rec: OvertimeRow, minutes: number): Promise<string> {
  const plan = await planDay(tx, ctx.tenantId, rec.employeeId, iso(rec.workDate));
  const type = plan.companyId ? await compType(tx, ctx.tenantId, plan.companyId) : null;
  const emp = await loadLeaveEmployee(tx, ctx.tenantId, rec.employeeId);
  const year = emp ? yearOf(emp, todayOf(ctx)) : null;
  if (!type || !emp || !year) throw new DomainError("BUSINESS_RULE", "errors.attendance.noTimeOff");
  const rows = await lockBalances(tx, ctx.tenantId, rec.employeeId, type.id, [year.start]);
  const id = await postEntry(tx, ctx.tenantId, rec.employeeId, type.id, rows.get(year.start)!, {
    kind: "overtime_credit",
    amount: new Decimal(minutes).div(60),
    entryDate: todayOf(ctx),
    sourceType: OVERTIME_SUBJECT,
    sourceId: rec.id,
    idempotencyKey: `toil:${rec.id}`,
    createdBy: ctx.userId,
  });
  if (!id) throw new DomainError("CONFLICT");
  return id;
}

const EMPLOYEE_NAMES = {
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
} as const;

registerSubject(OVERTIME_SUBJECT, {
  linkPath: () => "/me/attendance",
  describe: async (tx, ctx, overtimeId): Promise<SubjectDetail[]> => {
    const r = await tx.overtimeRecord.findFirst({
      where: { tenantId: ctx.tenantId, id: overtimeId },
      include: { employee: EMPLOYEE_NAMES },
    });
    if (!r) return [];
    const e = r.employee;
    return [
      {
        label: "employees.fields.employee",
        value: `${e.employeeNumber} · ${fullNameAr(e)} · ${fullNameEn(e)}`,
        kind: "text",
      },
      { label: "attendance.overtime.workDate", value: iso(r.workDate), kind: "date" },
      { label: "attendance.overtime.kind", value: `attendance.overtime.kinds.${r.kind}`, kind: "key" },
      {
        label: "attendance.overtime.requested",
        value: r.requestedMinutes === null ? null : String(r.requestedMinutes),
        kind: "text",
      },
      { label: "attendance.overtime.candidate", value: String(r.candidateMinutes), kind: "text" },
      {
        label: "attendance.overtime.compensation",
        value: `attendance.overtime.compensations.${r.compensation}`,
        kind: "key",
      },
      { label: "attendance.overtime.reason", value: r.reason, kind: "text" },
    ];
  },
  onFinished: async (tx, ctx, finished) => {
    if (finished.status === "changes_requested") return;
    await decide(tx, ctx, finished.subjectId, finished.status);
  },
});

// --- Lists ----------------------------------------------------------------------------------------

export type OvertimeView = {
  id: string;
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  workDate: string;
  kind: "workday" | "rest_day" | "holiday";
  candidateMinutes: number;
  requestedMinutes: number | null;
  limitMinutes: number | null;
  approvedMinutes: number;
  status: "pending" | "approved" | "rejected";
  inApproval: boolean;
  reason: string | null;
  compensation: Compensation;
};

const NAME = Prisma.sql`
  concat_ws(' ', e.first_name_ar, e.father_name_ar, e.grandfather_name_ar, e.family_name_ar) AS "nameAr",
  concat_ws(' ', e.first_name_en, e.father_name_en, e.grandfather_name_en, e.family_name_en) AS "nameEn"`;

/** Overtime records in the member's reach for a date range. */
export async function listOvertime(
  db: DbClient,
  ctx: TenantContext,
  opts: { from: string; to: string; status?: "pending" | "approved" | "rejected" },
): Promise<OvertimeView[]> {
  if (!allows(ctx, "overtime.view") && !allows(ctx, "team.attendance.view")) requirePermission(ctx, "overtime.view");
  return inTenant(db, ctx, async (tx) => {
    const filter = await listFilter(tx, ctx, ["overtime.view"], "team.attendance.view");
    if (!filter) return [];
    return tx.$queryRaw<OvertimeView[]>`
      WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))})
      SELECT o.id::text AS id, e.id::text AS "employeeId", e.employee_number AS "employeeNumber", ${NAME},
             to_char(o.work_date, 'YYYY-MM-DD') AS "workDate", o.kind::text AS kind,
             o.candidate_minutes AS "candidateMinutes", o.requested_minutes AS "requestedMinutes",
             o.limit_minutes AS "limitMinutes", o.approved_minutes AS "approvedMinutes", o.status::text AS status,
             (o.workflow_instance_id IS NOT NULL AND o.status = 'pending') AS "inApproval", o.reason,
             o.compensation::text AS compensation
        FROM overtime_record o
        JOIN employee e ON e.tenant_id = o.tenant_id AND e.id = o.employee_id
        JOIN p ON p.employee_id = e.id
       WHERE o.tenant_id = ${ctx.tenantId}::uuid AND ${filter.sql}
         AND o.work_date BETWEEN ${opts.from}::date AND ${opts.to}::date
         ${opts.status ? Prisma.sql`AND o.status = ${opts.status}::overtime_status` : Prisma.empty}
       ORDER BY o.work_date DESC, e.employee_number
       LIMIT 500`;
  });
}

/** One employee's overtime (their page, or the member's own). */
export async function employeeOvertime(
  db: DbClient,
  ctx: TenantContext,
  employeeId: string | null,
  range: { from: string; to: string },
): Promise<OvertimeView[]> {
  return inTenant(db, ctx, async (tx) => {
    const id = employeeId ?? selfEmployeeId(ctx, "self.attendance.view");
    if (employeeId) await readableEmployee(tx, ctx, employeeId, "overtime");
    const rows = await tx.overtimeRecord.findMany({
      where: { tenantId: ctx.tenantId, employeeId: id, workDate: { gte: day(range.from), lte: day(range.to) } },
      include: { employee: EMPLOYEE_NAMES },
      orderBy: { workDate: "desc" },
    });
    return rows.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      employeeNumber: r.employee.employeeNumber,
      nameAr: fullNameAr(r.employee),
      nameEn: fullNameEn(r.employee),
      workDate: iso(r.workDate),
      kind: r.kind,
      candidateMinutes: r.candidateMinutes,
      requestedMinutes: r.requestedMinutes,
      limitMinutes: r.limitMinutes,
      approvedMinutes: r.approvedMinutes,
      status: r.status,
      inApproval: r.workflowInstanceId !== null && r.status === "pending",
      reason: r.reason,
      compensation: r.compensation,
    }));
  });
}
