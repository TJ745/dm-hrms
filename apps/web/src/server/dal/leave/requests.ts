import "server-only";
import {
  type BalanceRow,
  type LeaveEmployee,
  leaveCalendar,
  loadLeaveEmployee,
  loadPolicies,
  lockBalances,
  movePending,
  negativeLimitOn,
  planDays,
  positionOn,
  postEntry,
  projectYear,
  yearOf,
} from "@dmhr/attendance";
import {
  type CountedDay,
  type PayTier,
  Decimal,
  addDays,
  assignTiers,
  completedServiceMonths,
  countLeaveDays,
  leaveYearOf,
  rollingSickYearStart,
} from "@dmhr/business-logic";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import type { Step } from "@dmhr/workflows";
import { DOCUMENT_MAX_BYTES, DOCUMENT_TYPES, type LeaveRequestInput } from "@dmhr/validation";
import { audit } from "../../audit";
import { type TenantContext, inTenant } from "../../context";
import { DomainError } from "../../result";
import { assertNotLocked, recalculate } from "../attendance/access";
import { day, iso, todayOf } from "../employees/access";
import { fullNameAr, fullNameEn } from "../employees/employees";
import { activateFile, createPendingFile, presignUpload, verifyPendingFile } from "../files";
import {
  type SubjectDetail,
  cancelInstance,
  ensureDefaultDefinition,
  managerThenHrSteps,
  registerSubject,
  startWorkflow,
} from "../workflow";
import { leaveManaged, requestActor, selfLeaveEmployee } from "./access";
import { eligibilityOf, tiersOf } from "./types";

/**
 * Leave requests (MODULES I "Applications", D53, D55). The days are counted from the employee's
 * schedule and work calendar (AC2). Days of a balance type are reserved in the balance when the
 * request is submitted and taken by a usage entry when it is approved, both under the balance
 * row's lock (AC3); the balance is checked again at approval. Approval goes through the
 * workflow: the manager, then HR for more than five days (MODULES O AC1).
 */

export const LEAVE_SUBJECT = "leave_request";
export const LEAVE_CANCELLATION_SUBJECT = "leave_cancellation";

/** Requests longer than this also go to HR (MODULES O AC1). */
export const LEAVE_SINGLE_STEP_DAYS = 5;

const ZERO = new Decimal(0);
const dec = (v: { toString(): string } | null | undefined) => new Decimal(v ? v.toString() : 0);

type TypeRecord = Prisma.LeaveTypeGetPayload<object>;
type RequestRecord = Prisma.LeaveRequestGetPayload<object>;

// --- Attachments -------------------------------------------------------------------------------

export async function requestLeaveUpload(
  db: DbClient,
  ctx: TenantContext,
  input: { employeeId?: string; fileName: string; contentType: string; size: number },
): Promise<{ fileId: string; uploadUrl: string }> {
  if (!(DOCUMENT_TYPES as readonly string[]).includes(input.contentType))
    throw new DomainError("BUSINESS_RULE", "errors.files.documentMismatch");
  if (input.size <= 0 || input.size > DOCUMENT_MAX_BYTES)
    throw new DomainError("BUSINESS_RULE", "errors.files.tooLarge");
  const file = await inTenant(db, ctx, async (tx) => {
    await requestActor(tx, ctx, input.employeeId);
    return createPendingFile(tx, ctx, {
      area: "attachments",
      purpose: "leave_attachment",
      fileName: input.fileName,
      contentType: input.contentType,
      size: input.size,
    });
  });
  return { fileId: file.id, uploadUrl: await presignUpload(file, input.contentType, input.size) };
}

// --- Counting --------------------------------------------------------------------------------

type PlannedDay = CountedDay & { leaveYearStart: string };

/** The request's days in the type's unit, each with the leave year it takes from. */
async function countDays(
  tx: Tx,
  ctx: TenantContext,
  emp: LeaveEmployee,
  type: TypeRecord,
  input: Pick<LeaveRequestInput, "startDate" | "endDate" | "startHalf" | "endHalf" | "hours">,
): Promise<PlannedDay[]> {
  const invalid = (field: string, key: string): never => {
    throw new DomainError("VALIDATION", undefined, undefined, { [field]: [key] });
  };
  if (type.unit === "hour") {
    if (input.startDate !== input.endDate) invalid("endDate", "errors.leave.hoursOneDay");
    if (input.hours === null) invalid("hours", "errors.validation.required");
  } else if (input.hours !== null) invalid("hours", "errors.leave.hoursNotAllowed");
  if (type.unit !== "half_day" && (input.startHalf || input.endHalf)) invalid("startHalf", "errors.leave.noHalfDays");
  if (input.startDate === input.endDate && input.startHalf && input.endHalf)
    invalid("endHalf", "errors.leave.bothHalves");
  const plans = await planDays(tx, ctx.tenantId, emp.employeeId, input.startDate, input.endDate);
  const counted = countLeaveDays(leaveCalendar(plans), {
    counting: type.unit === "hour" ? "working_days" : type.counting,
    startHalf: input.startHalf,
    endHalf: input.endHalf,
  });
  if (!counted.ok)
    invalid("startDate", counted.reason === "notEmployed" ? "errors.leave.notEmployed" : "errors.leave.nothingToCount");
  const days = (counted as Extract<typeof counted, { ok: true }>).days;
  return days.map((d) => ({
    date: d.date,
    fraction: type.unit === "hour" ? input.hours! : d.fraction,
    leaveYearStart: yearOf(emp, d.date)!.start,
  }));
}

/** Sum of the days' amounts by leave year. */
function byYear(days: readonly { leaveYearStart: string; fraction: number }[]): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  for (const d of days) out.set(d.leaveYearStart, (out.get(d.leaveYearStart) ?? ZERO).plus(d.fraction));
  return out;
}

// --- Rules --------------------------------------------------------------------------------------

/** Eligibility, limits and overlaps (MODULES I). Throws the first rule that fails. */
async function checkRules(
  tx: Tx,
  ctx: TenantContext,
  emp: LeaveEmployee,
  type: TypeRecord,
  input: { startDate: string; endDate: string },
  days: readonly PlannedDay[],
  excludeRequestId: string | null,
) {
  const rule = (key: string, params?: Record<string, string | number>): never => {
    throw new DomainError("BUSINESS_RULE", key, params);
  };
  const service = emp.service!;
  const e = eligibilityOf(type.eligibility);
  if (e.gender && e.gender !== emp.gender) rule("errors.leave.notEligibleGender");
  if (e.minServiceMonths && completedServiceMonths(service.hireDate, input.startDate) < e.minServiceMonths)
    rule("errors.leave.notEligibleService", { months: e.minServiceMonths });
  const others = {
    tenantId: ctx.tenantId,
    employeeId: emp.employeeId,
    leaveTypeId: type.id,
    status: { in: ["pending", "approved"] as ("pending" | "approved")[] },
    ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
  };
  if (
    e.oncePerEmployment &&
    (await tx.leaveRequest.count({ where: { ...others, startDate: { gte: day(service.hireDate) } } })) > 0
  )
    rule("errors.leave.oncePerEmployment");
  const total = days.reduce((s, d) => s + d.fraction, 0);
  if (type.maxPerRequest !== null && total > Number(type.maxPerRequest))
    rule("errors.leave.maxPerRequest", { max: Number(type.maxPerRequest) });
  if (type.maxPerYear !== null) {
    for (const [year, amount] of byYear(days)) {
      const taken = await tx.leaveRequestDay.aggregate({
        where: { tenantId: ctx.tenantId, leaveYearStart: day(year), request: others },
        _sum: { amount: true },
      });
      if (dec(taken._sum.amount).plus(amount).gt(dec(type.maxPerYear)))
        rule("errors.leave.maxPerYear", { max: Number(type.maxPerYear) });
    }
  }
  const overlap = await tx.leaveRequest.count({
    where: {
      tenantId: ctx.tenantId,
      employeeId: emp.employeeId,
      status: { in: ["pending", "approved"] },
      startDate: { lte: day(input.endDate) },
      endDate: { gte: day(input.startDate) },
      ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
    },
  });
  if (overlap > 0) rule("errors.leave.overlap");
}

/**
 * Pay percent of each day: sick-pay tiers in the sick-leave year (CALCULATIONS §6.3), or the
 * type's one rate. `counted` says which other requests' days already used the tiers.
 */
async function payPercents(
  tx: Tx,
  ctx: TenantContext,
  emp: LeaveEmployee,
  type: TypeRecord,
  days: readonly PlannedDay[],
  counted: { statuses: ("pending" | "approved")[]; excludeRequestId: string | null },
): Promise<{ ok: true; percents: number[] } | { ok: false }> {
  const tiers = tiersOf(type.payTiers) as PayTier[];
  if (tiers.length === 0 || !type.tierYearBasis) return { ok: true, percents: days.map(() => type.paidPercent) };
  const first = days[0]!.date;
  const earlier = await tx.leaveRequestDay.findMany({
    where: {
      tenantId: ctx.tenantId,
      employeeId: emp.employeeId,
      date: { gte: day(addDays(first, -800)), lt: day(first) },
      request: {
        leaveTypeId: type.id,
        status: { in: counted.statuses },
        ...(counted.excludeRequestId ? { id: { not: counted.excludeRequestId } } : {}),
      },
    },
    select: { date: true, amount: true },
    orderBy: { date: "asc" },
  });
  const history = earlier.map((d) => ({ date: iso(d.date), fraction: Number(d.amount) }));
  const hire = emp.service!.hireDate;
  const percents: number[] = [];
  for (const d of days) {
    const start =
      type.tierYearBasis === "rolling"
        ? rollingSickYearStart(
            history.map((h) => h.date),
            d.date,
          )
        : leaveYearOf(d.date, type.tierYearBasis === "service" ? "SERVICE_YEAR" : "CALENDAR_YEAR", hire).start;
    const previous = history.filter((h) => h.date >= start && h.date < d.date).reduce((s, h) => s + h.fraction, 0);
    const result = assignTiers(previous, [d], tiers);
    if (!result.ok) return { ok: false };
    percents.push(result.days[0]!.payPercent);
    history.push({ date: d.date, fraction: d.fraction });
  }
  return { ok: true, percents };
}

/**
 * The balance check (D55): each leave year the request takes from must hold its days, projected
 * to the request's first day in that year, down to the company's negative limit for day-based
 * types. `rows` are the locked balance rows; `exclude` takes back this request's own reservation
 * at approval.
 */
function checkBalance(
  emp: LeaveEmployee,
  type: TypeRecord,
  policies: Awaited<ReturnType<typeof loadPolicies>>,
  rows: Map<string, BalanceRow>,
  days: readonly PlannedDay[],
  exclude: Map<string, Decimal> = new Map(),
) {
  for (const [year, amount] of byYear(days)) {
    const asOf = days.find((d) => d.leaveYearStart === year)!.date;
    const projection = projectYear(emp, type.id, policies, [...rows.values()], asOf, exclude);
    const available = projection?.available ?? ZERO;
    const floor = type.unit === "hour" ? ZERO : negativeLimitOn(emp, asOf).neg();
    if (available.minus(amount).lt(floor))
      throw new DomainError("BUSINESS_RULE", "errors.leave.insufficientBalance", {
        available: available.toDecimalPlaces(2, Decimal.ROUND_DOWN).toNumber(),
        requested: amount.toNumber(),
      });
  }
}

// --- Submitting -------------------------------------------------------------------------------

async function leaveSteps(tx: Tx, tenantId: string): Promise<Step[]> {
  const steps = await managerThenHrSteps(tx, tenantId);
  return steps.map((s, i) =>
    i === 0 ? s : { ...s, skipIf: { attr: "days", op: "lte", value: LEAVE_SINGLE_STEP_DAYS } },
  );
}

async function loadEmployee(tx: Tx, ctx: TenantContext, employeeId: string): Promise<LeaveEmployee> {
  const emp = await loadLeaveEmployee(tx, ctx.tenantId, employeeId);
  if (!emp || !emp.service) throw new DomainError("BUSINESS_RULE", "errors.leave.notEmployed");
  return emp;
}

export async function submitLeaveRequest(
  db: DbClient,
  ctx: TenantContext,
  input: LeaveRequestInput,
): Promise<{ requestId: string; status: "pending" | "approved"; amount: number }> {
  const file = input.attachmentFileId
    ? await verifyPendingFile(db, ctx, {
        fileId: input.attachmentFileId,
        purpose: "leave_attachment",
        maxBytes: DOCUMENT_MAX_BYTES,
      })
    : null;
  return inTenant(db, ctx, async (tx) => {
    const { employeeId } = await requestActor(tx, ctx, input.employeeId);
    // One request at a time per employee: limits and tiers read other requests.
    await tx.$queryRaw`SELECT id FROM employee WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${employeeId}::uuid FOR UPDATE`;
    const type = await tx.leaveType.findFirst({
      where: { tenantId: ctx.tenantId, id: input.leaveTypeId, active: true },
    });
    if (!type)
      throw new DomainError("VALIDATION", undefined, undefined, { leaveTypeId: ["errors.leave.typeUnavailable"] });
    const emp = await loadEmployee(tx, ctx, employeeId);
    if (positionOn(emp, input.startDate)?.companyId !== type.companyId)
      throw new DomainError("VALIDATION", undefined, undefined, { leaveTypeId: ["errors.leave.typeUnavailable"] });
    const today = todayOf(ctx);
    if (!type.allowAdvance && input.startDate > today)
      throw new DomainError("VALIDATION", undefined, undefined, { startDate: ["errors.leave.noAdvance"] });
    if (input.delegateEmployeeId) {
      const ok =
        input.delegateEmployeeId !== employeeId &&
        (await tx.employee.count({
          where: { tenantId: ctx.tenantId, id: input.delegateEmployeeId, deletedAt: null, status: { not: "exited" } },
        })) === 1;
      if (!ok)
        throw new DomainError("VALIDATION", undefined, undefined, { delegateEmployeeId: ["errors.leave.badDelegate"] });
    }
    const days = await countDays(tx, ctx, emp, type, input);
    await assertNotLocked(tx, ctx.tenantId, employeeId, input.startDate, input.endDate);
    await checkRules(tx, ctx, emp, type, input, days, null);
    if (type.requiresAttachment && !file)
      throw new DomainError("VALIDATION", undefined, undefined, {
        attachmentFileId: ["errors.leave.attachmentRequired"],
      });
    const tiers = await payPercents(tx, ctx, emp, type, days, {
      statuses: ["pending", "approved"],
      excludeRequestId: null,
    });
    if (!tiers.ok) throw new DomainError("BUSINESS_RULE", "errors.leave.sickExhausted");

    const amount = days.reduce((s, d) => s.plus(d.fraction), ZERO);
    if (type.usesBalance) {
      const policies = await loadPolicies(tx, ctx.tenantId, type.id);
      const rows = await lockBalances(tx, ctx.tenantId, employeeId, type.id, [...byYear(days).keys()]);
      checkBalance(emp, type, policies, rows, days);
      for (const [year, a] of byYear(days)) await movePending(tx, ctx.tenantId, rows.get(year)!, a);
    }
    if (file) await activateFile(tx, ctx, file.id);
    let requestId: string;
    try {
      ({ id: requestId } = await tx.leaveRequest.create({
        data: {
          tenantId: ctx.tenantId,
          employeeId,
          leaveTypeId: type.id,
          companyId: type.companyId,
          startDate: day(input.startDate),
          endDate: day(input.endDate),
          startHalf: input.startHalf,
          endHalf: input.endHalf,
          amount: amount.toFixed(4),
          reason: input.reason,
          contact: input.contact,
          delegateEmployeeId: input.delegateEmployeeId,
          attachmentFileId: file?.id ?? null,
          requestedBy: ctx.membershipId,
        },
        select: { id: true },
      }));
    } catch (error) {
      if (String(error instanceof Error ? error.message : error).includes("leave_request_no_overlap"))
        throw new DomainError("BUSINESS_RULE", "errors.leave.overlap");
      throw error;
    }
    await tx.leaveRequestDay.createMany({
      data: days.map((d) => ({
        tenantId: ctx.tenantId,
        requestId,
        employeeId,
        date: day(d.date),
        amount: new Decimal(d.fraction).toFixed(4),
        leaveYearStart: day(d.leaveYearStart),
      })),
    });
    await audit(tx, ctx, {
      action: "leave.request",
      entityType: "employee",
      entityId: employeeId,
      changes: {
        requestId,
        leaveType: type.code,
        startDate: input.startDate,
        endDate: input.endDate,
        amount: amount.toFixed(4),
      },
    });
    const position = positionOn(emp, input.startDate)!;
    await ensureDefaultDefinition(tx, ctx, {
      subjectType: LEAVE_SUBJECT,
      nameAr: "طلب إجازة",
      nameEn: "Leave request",
      steps: await leaveSteps(tx, ctx.tenantId),
    });
    const started = await startWorkflow(tx, ctx, {
      subjectType: LEAVE_SUBJECT,
      subjectId: requestId,
      attrs: {
        companyId: type.companyId,
        branchId: position.branchId,
        leaveTypeId: type.id,
        category: type.category,
        days: type.unit === "hour" ? 0 : amount.toNumber(),
      },
      employeeId,
      companyId: type.companyId,
    });
    await tx.leaveRequest.update({ where: { id: requestId }, data: { workflowInstanceId: started.instanceId } });
    if (started.status === "approved") await approveRequest(tx, ctx, requestId);
    return { requestId, status: started.status, amount: amount.toNumber() };
  });
}

// --- Deciding ----------------------------------------------------------------------------------

async function lockRequest(tx: Tx, ctx: TenantContext, requestId: string): Promise<RequestRecord | null> {
  await tx.$queryRaw`SELECT id FROM leave_request WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${requestId}::uuid FOR UPDATE`;
  return tx.leaveRequest.findFirst({ where: { tenantId: ctx.tenantId, id: requestId } });
}

async function requestDays(tx: Tx, ctx: TenantContext, requestId: string): Promise<PlannedDay[]> {
  const rows = await tx.leaveRequestDay.findMany({
    where: { tenantId: ctx.tenantId, requestId },
    orderBy: { date: "asc" },
  });
  return rows.map((d) => ({ date: iso(d.date), fraction: Number(d.amount), leaveYearStart: iso(d.leaveYearStart) }));
}

/** Approved (in the approver's transaction): the balance is checked again and the days are taken. */
async function approveRequest(tx: Tx, ctx: TenantContext, requestId: string): Promise<void> {
  const r = await lockRequest(tx, ctx, requestId);
  if (!r || r.status !== "pending") return;
  const type = await tx.leaveType.findFirstOrThrow({ where: { tenantId: ctx.tenantId, id: r.leaveTypeId } });
  const emp = await loadEmployee(tx, ctx, r.employeeId);
  const days = await requestDays(tx, ctx, r.id);
  await assertNotLocked(tx, ctx.tenantId, r.employeeId, iso(r.startDate), iso(r.endDate));
  const pay = await payPercents(tx, ctx, emp, type, days, { statuses: ["approved"], excludeRequestId: r.id });
  if (!pay.ok) throw new DomainError("BUSINESS_RULE", "errors.leave.sickExhausted");
  if (type.usesBalance) {
    const policies = await loadPolicies(tx, ctx.tenantId, type.id);
    const amounts = byYear(days);
    const rows = await lockBalances(tx, ctx.tenantId, r.employeeId, type.id, [...amounts.keys()]);
    checkBalance(emp, type, policies, rows, days, amounts);
    for (const [year, amount] of amounts) {
      const row = rows.get(year)!;
      await movePending(tx, ctx.tenantId, row, amount.neg());
      await postEntry(tx, ctx.tenantId, r.employeeId, type.id, row, {
        kind: "usage",
        amount: amount.neg(),
        entryDate: days.find((d) => d.leaveYearStart === year)!.date,
        sourceType: LEAVE_SUBJECT,
        sourceId: r.id,
        idempotencyKey: `usage:${r.id}:${year}`,
        createdBy: ctx.userId,
      });
    }
  }
  for (let i = 0; i < days.length; i++) {
    await tx.leaveRequestDay.updateMany({
      where: { tenantId: ctx.tenantId, requestId: r.id, date: day(days[i]!.date) },
      data: { payPercent: pay.percents[i]! },
    });
  }
  await tx.leaveRequest.update({
    where: { id: r.id },
    data: { status: "approved", decidedAt: ctx.now(), version: { increment: 1 } },
  });
  await audit(tx, ctx, {
    action: "leave.approve",
    entityType: "employee",
    entityId: r.employeeId,
    changes: { requestId: r.id, leaveType: type.code, amount: r.amount.toString() },
  });
  await extendProbation(tx, ctx, emp, r.id);
  await recalculate(tx, ctx, r.employeeId, iso(r.startDate), iso(r.endDate));
}

/** Rejected or withdrawn while pending: the reserved days are released. */
async function closePending(tx: Tx, ctx: TenantContext, requestId: string, status: "rejected" | "cancelled") {
  const r = await lockRequest(tx, ctx, requestId);
  if (!r || r.status !== "pending") return;
  const type = await tx.leaveType.findFirstOrThrow({ where: { tenantId: ctx.tenantId, id: r.leaveTypeId } });
  if (type.usesBalance) {
    const amounts = byYear(await requestDays(tx, ctx, r.id));
    const rows = await lockBalances(tx, ctx.tenantId, r.employeeId, type.id, [...amounts.keys()]);
    for (const [year, amount] of amounts) await movePending(tx, ctx.tenantId, rows.get(year)!, amount.neg());
  }
  await tx.leaveRequest.update({
    where: { id: r.id },
    data: { status, decidedAt: ctx.now(), version: { increment: 1 } },
  });
  await audit(tx, ctx, {
    action: status === "rejected" ? "leave.reject" : "leave.withdraw",
    entityType: "employee",
    entityId: r.employeeId,
    changes: { requestId: r.id, leaveType: type.code },
  });
}

/**
 * Gives back approved days: a reversing entry per leave year (CALCULATIONS §6.1: cancelling
 * writes a reversing entry). A year already closed takes the reversal in the current year.
 */
async function reverseDays(
  tx: Tx,
  ctx: TenantContext,
  r: RequestRecord,
  type: TypeRecord,
  days: readonly PlannedDay[],
  tag: string,
) {
  if (!type.usesBalance || days.length === 0) return;
  const emp = await loadEmployee(tx, ctx, r.employeeId);
  for (const [year, amount] of byYear(days)) {
    let target = year;
    let rows = await lockBalances(tx, ctx.tenantId, r.employeeId, type.id, [year]);
    if (rows.get(year)!.closed) {
      target = yearOf(emp, todayOf(ctx))!.start;
      rows = await lockBalances(tx, ctx.tenantId, r.employeeId, type.id, [target]);
    }
    await postEntry(tx, ctx.tenantId, r.employeeId, type.id, rows.get(target)!, {
      kind: "usage_reversal",
      amount,
      entryDate: days.find((d) => d.leaveYearStart === year)!.date,
      sourceType: LEAVE_SUBJECT,
      sourceId: r.id,
      idempotencyKey: `reversal:${r.id}:${year}:${tag}`,
      createdBy: ctx.userId,
    });
  }
}

/** The requester withdraws a pending request at once (D53). */
export async function withdrawLeaveRequest(db: DbClient, ctx: TenantContext, requestId: string): Promise<void> {
  const r = await inTenant(db, ctx, (tx) =>
    tx.leaveRequest.findFirst({ where: { tenantId: ctx.tenantId, id: requestId } }),
  );
  if (!r || !r.workflowInstanceId) throw new DomainError("NOT_FOUND");
  if (r.requestedBy !== ctx.membershipId) {
    if (r.employeeId !== ctx.employeeId) throw new DomainError("NOT_FOUND");
    throw new DomainError("BUSINESS_RULE", "errors.leave.notRequester");
  }
  if (r.status !== "pending") throw new DomainError("CONFLICT");
  await cancelInstance(db, ctx, { instanceId: r.workflowInstanceId });
}

// --- Cancelling approved leave (D53) ------------------------------------------------------------

/** Approved leave that hasn't started: a cancellation request to the manager. */
export async function requestLeaveCancellation(
  db: DbClient,
  ctx: TenantContext,
  input: { requestId: string; reason: string },
): Promise<{ cancellationId: string; status: "pending" | "approved" }> {
  return inTenant(db, ctx, async (tx) => {
    const r = await tx.leaveRequest.findFirst({ where: { tenantId: ctx.tenantId, id: input.requestId } });
    if (!r) throw new DomainError("NOT_FOUND");
    await requestActor(tx, ctx, r.employeeId === ctx.employeeId ? undefined : r.employeeId);
    if (r.status !== "approved") throw new DomainError("CONFLICT");
    if (iso(r.startDate) <= todayOf(ctx)) throw new DomainError("BUSINESS_RULE", "errors.leave.alreadyStarted");
    let cancellationId: string;
    try {
      ({ id: cancellationId } = await tx.leaveCancellation.create({
        data: {
          tenantId: ctx.tenantId,
          requestId: r.id,
          employeeId: r.employeeId,
          reason: input.reason,
          requestedBy: ctx.membershipId,
        },
        select: { id: true },
      }));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        throw new DomainError("CONFLICT", "errors.leave.cancellationPending");
      throw error;
    }
    await audit(tx, ctx, {
      action: "leave.cancellation_request",
      entityType: "employee",
      entityId: r.employeeId,
      changes: { requestId: r.id, cancellationId },
    });
    // The manager decides (D53); nobody found falls back to HR admins.
    const managerStep = (await managerThenHrSteps(tx, ctx.tenantId))[0]!;
    await ensureDefaultDefinition(tx, ctx, {
      subjectType: LEAVE_CANCELLATION_SUBJECT,
      nameAr: "إلغاء إجازة",
      nameEn: "Leave cancellation",
      steps: [managerStep],
    });
    const plan = (await planDays(tx, ctx.tenantId, r.employeeId, iso(r.startDate), iso(r.startDate)))[0];
    const started = await startWorkflow(tx, ctx, {
      subjectType: LEAVE_CANCELLATION_SUBJECT,
      subjectId: cancellationId,
      attrs: { companyId: r.companyId, branchId: plan?.branchId ?? null, leaveTypeId: r.leaveTypeId },
      employeeId: r.employeeId,
      companyId: r.companyId,
    });
    await tx.leaveCancellation.update({
      where: { id: cancellationId },
      data: { workflowInstanceId: started.instanceId },
    });
    if (started.status === "approved") await applyCancellation(tx, ctx, cancellationId);
    return { cancellationId, status: started.status };
  });
}

async function applyCancellation(tx: Tx, ctx: TenantContext, cancellationId: string): Promise<void> {
  const c = await tx.leaveCancellation.findFirst({ where: { tenantId: ctx.tenantId, id: cancellationId } });
  if (!c || c.status !== "pending") return;
  const r = await lockRequest(tx, ctx, c.requestId);
  if (!r || r.status !== "approved") throw new DomainError("CONFLICT");
  // Started meanwhile: HR changes it instead (D53), so this one can only be rejected.
  if (iso(r.startDate) <= todayOf(ctx)) throw new DomainError("BUSINESS_RULE", "errors.leave.alreadyStarted");
  await cancelApproved(tx, ctx, r, null, c.reason);
  await tx.leaveCancellation.update({
    where: { id: c.id },
    data: { status: "approved", decidedAt: ctx.now(), version: { increment: 1 } },
  });
}

/**
 * Cancels approved leave from `fromDay` on (all of it when null): the days go back to the
 * balance, attendance is recalculated and any probation extension shrinks.
 */
async function cancelApproved(
  tx: Tx,
  ctx: TenantContext,
  r: RequestRecord,
  lastDay: string | null,
  reason: string,
): Promise<void> {
  const type = await tx.leaveType.findFirstOrThrow({ where: { tenantId: ctx.tenantId, id: r.leaveTypeId } });
  const days = await requestDays(tx, ctx, r.id);
  const removed = lastDay === null ? days : days.filter((d) => d.date > lastDay);
  const from = removed[0]?.date ?? iso(r.startDate);
  await assertNotLocked(tx, ctx.tenantId, r.employeeId, from, iso(r.endDate));
  await reverseDays(tx, ctx, r, type, removed, String(r.version));
  if (lastDay === null) {
    await tx.leaveRequest.update({
      where: { id: r.id },
      data: {
        status: "cancelled",
        changeReason: reason,
        decidedAt: r.decidedAt ?? ctx.now(),
        version: { increment: 1 },
      },
    });
  } else {
    await tx.leaveRequestDay.deleteMany({
      where: { tenantId: ctx.tenantId, requestId: r.id, date: { gt: day(lastDay) } },
    });
    const kept = days.filter((d) => d.date <= lastDay).reduce((s, d) => s.plus(d.fraction), ZERO);
    await tx.leaveRequest.update({
      where: { id: r.id },
      data: {
        endDate: day(lastDay),
        endHalf: false,
        originalEndDate: r.originalEndDate ?? r.endDate,
        amount: kept.toFixed(4),
        changeReason: reason,
        version: { increment: 1 },
      },
    });
  }
  await audit(tx, ctx, {
    action: lastDay === null ? "leave.cancel" : "leave.cut_short",
    entityType: "employee",
    entityId: r.employeeId,
    changes: {
      requestId: r.id,
      leaveType: type.code,
      endDate: lastDay === null ? null : [iso(r.endDate), lastDay],
      returned: removed.reduce((s, d) => s + d.fraction, 0),
      reason,
    },
  });
  await extendProbation(tx, ctx, await loadEmployee(tx, ctx, r.employeeId), r.id);
  await recalculate(tx, ctx, r.employeeId, from, iso(r.endDate));
}

/**
 * HR, once leave has started (D53): cut it short to a new last day, or cancel it, with a
 * reason. Needs `leave.request.onbehalf` at the employee's position.
 */
export async function changeStartedLeave(
  db: DbClient,
  ctx: TenantContext,
  input: { requestId: string; lastDay: string | null; reason: string },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const found = await tx.leaveRequest.findFirst({ where: { tenantId: ctx.tenantId, id: input.requestId } });
    if (!found) throw new DomainError("NOT_FOUND");
    await leaveManaged(tx, ctx, found.employeeId, "leave.request.onbehalf");
    const r = (await lockRequest(tx, ctx, found.id))!;
    if (r.status !== "approved") throw new DomainError("CONFLICT");
    if (iso(r.startDate) > todayOf(ctx)) throw new DomainError("BUSINESS_RULE", "errors.leave.notStarted");
    if (input.lastDay !== null && (input.lastDay < iso(r.startDate) || input.lastDay >= iso(r.endDate)))
      throw new DomainError("VALIDATION", undefined, undefined, { lastDay: ["errors.leave.cutShortDate"] });
    await cancelApproved(tx, ctx, r, input.lastDay, input.reason);
  });
}

// --- Probation (CALCULATIONS §10 row 9: leave days don't count) ------------------------------

/**
 * Leave days inside probation push its end back by as many days (VERIFY). Whole leave days
 * count; half days and hours don't. The extension a request gave is kept as employee events
 * (probation_extension, source "leave"), so cancelling the leave takes it back. Only while
 * the employee is still on probation.
 */
async function extendProbation(tx: Tx, ctx: TenantContext, emp: LeaveEmployee, requestId: string): Promise<void> {
  if (!emp.periodId || !emp.probationEndDate) return;
  const employee = await tx.employee.findFirst({
    where: { tenantId: ctx.tenantId, id: emp.employeeId },
    select: { status: true },
  });
  if (employee?.status !== "probation") return;
  const events = await tx.employeeEvent.findMany({
    where: { tenantId: ctx.tenantId, employeeId: emp.employeeId, type: "probation_extension", status: "applied" },
    select: { payload: true },
  });
  const given = events
    .map((e) => e.payload as { source?: string; requestId?: string; days?: number })
    .filter((p) => p.source === "leave" && p.requestId === requestId)
    .reduce((s, p) => s + (p.days ?? 0), 0);
  const baseEnd = addDays(emp.probationEndDate, -given);
  const r = await tx.leaveRequest.findFirstOrThrow({ where: { tenantId: ctx.tenantId, id: requestId } });
  const whole =
    r.status === "approved"
      ? (await requestDays(tx, ctx, requestId)).filter((d) => d.fraction >= 1).map((d) => d.date)
      : [];
  // Each leave day inside the (growing) probation adds a day.
  let end = baseEnd;
  let counted = 0;
  for (;;) {
    const inside = whole.filter((d) => d >= emp.service!.hireDate && d <= end).length;
    if (inside === counted) break;
    counted = inside;
    end = addDays(baseEnd, counted);
  }
  const delta = counted - given;
  if (delta === 0) return;
  const newEnd = addDays(emp.probationEndDate, delta);
  await tx.employmentPeriod.update({
    where: { id: emp.periodId },
    data: { probationEndDate: day(newEnd), version: { increment: 1 } },
  });
  await tx.employeeEvent.create({
    data: {
      tenantId: ctx.tenantId,
      employeeId: emp.employeeId,
      type: "probation_extension",
      effectiveDate: day(todayOf(ctx)),
      payload: {
        periodId: emp.periodId,
        previousEndDate: emp.probationEndDate,
        newEndDate: newEnd,
        source: "leave",
        requestId,
        days: delta,
      },
      note: "leave",
      status: "applied",
      requestedBy: ctx.membershipId,
      appliedAt: ctx.now(),
    },
  });
  await audit(tx, ctx, {
    action: "employee.probation_leave_extension",
    entityType: "employee",
    entityId: emp.employeeId,
    changes: { requestId, probationEndDate: [emp.probationEndDate, newEnd], days: delta },
  });
  emp.probationEndDate = newEnd;
}

// --- Workflow subjects --------------------------------------------------------------------------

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

async function describeRequest(tx: Tx, ctx: TenantContext, requestId: string): Promise<SubjectDetail[]> {
  const r = await tx.leaveRequest.findFirst({
    where: { tenantId: ctx.tenantId, id: requestId },
    include: {
      employee: EMPLOYEE_NAMES,
      delegate: EMPLOYEE_NAMES,
      leaveType: { select: { nameAr: true, nameEn: true, unit: true, usesBalance: true } },
      attachment: { select: { originalName: true } },
    },
  });
  if (!r) return [];
  const e = r.employee;
  const unit = r.leaveType.unit === "hour" ? "leave.units.hours" : "leave.units.days";
  return [
    {
      label: "employees.fields.employee",
      value: `${e.employeeNumber} · ${fullNameAr(e)} · ${fullNameEn(e)}`,
      kind: "text",
    },
    { label: "leave.fields.type", value: `${r.leaveType.nameAr} · ${r.leaveType.nameEn}`, kind: "text" },
    { label: "leave.fields.startDate", value: iso(r.startDate), kind: "date" },
    { label: "leave.fields.endDate", value: iso(r.endDate), kind: "date" },
    { label: "leave.fields.amount", value: Number(r.amount).toString(), kind: "text" },
    { label: "leave.fields.unit", value: unit, kind: "key" },
    { label: "leave.fields.reason", value: r.reason, kind: "text" },
    { label: "leave.fields.contact", value: r.contact, kind: "text" },
    {
      label: "leave.fields.delegate",
      value: r.delegate ? `${r.delegate.employeeNumber} · ${fullNameAr(r.delegate)} · ${fullNameEn(r.delegate)}` : null,
      kind: "text",
    },
    { label: "leave.fields.attachment", value: r.attachment?.originalName ?? null, kind: "text" },
  ];
}

async function requestAttachment(tx: Tx, ctx: TenantContext, requestId: string) {
  const r = await tx.leaveRequest.findFirst({
    where: { tenantId: ctx.tenantId, id: requestId },
    select: { attachment: { select: { storageKey: true, mimeType: true, originalName: true, state: true } } },
  });
  const f = r?.attachment;
  return f && f.state === "active"
    ? { storageKey: f.storageKey, mimeType: f.mimeType, originalName: f.originalName }
    : null;
}

registerSubject(LEAVE_SUBJECT, {
  linkPath: () => "/me/leave",
  describe: describeRequest,
  attachment: requestAttachment,
  onFinished: async (tx, ctx, finished) => {
    if (finished.status === "approved") return approveRequest(tx, ctx, finished.subjectId);
    if (finished.status === "changes_requested") return;
    await closePending(tx, ctx, finished.subjectId, finished.status);
  },
});

registerSubject(LEAVE_CANCELLATION_SUBJECT, {
  linkPath: () => "/me/leave",
  describe: async (tx, ctx, cancellationId) => {
    const c = await tx.leaveCancellation.findFirst({ where: { tenantId: ctx.tenantId, id: cancellationId } });
    if (!c) return [];
    return [
      ...(await describeRequest(tx, ctx, c.requestId)).filter((d) => d.label !== "leave.fields.attachment"),
      { label: "leave.fields.cancellationReason", value: c.reason, kind: "text" },
    ];
  },
  onFinished: async (tx, ctx, finished) => {
    if (finished.status === "approved") return applyCancellation(tx, ctx, finished.subjectId);
    if (finished.status === "changes_requested") return;
    await tx.leaveCancellation.updateMany({
      where: { tenantId: ctx.tenantId, id: finished.subjectId, status: "pending" },
      data: { status: finished.status, decidedAt: ctx.now(), version: { increment: 1 } },
    });
  },
});

/** Self-service guard used by pages: the member's own employee id for leave. */
export function ownLeaveEmployee(ctx: TenantContext): string {
  return selfLeaveEmployee(ctx, "self.leave.view");
}
