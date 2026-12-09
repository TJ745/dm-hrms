import "server-only";
import { addDays, PROBATION_MAX_DAYS, probationEnd, probationLength, statusOn } from "@dmhr/business-logic";
import { type DbClient, type Prisma, type Tx } from "@dmhr/database";
import type { Step } from "@dmhr/workflows";
import {
  EXIT_TYPES,
  type EmploymentChangeInput,
  type ExitInput,
  type OrgHeadInput,
  type RehireInput,
} from "@dmhr/validation";
import { z } from "zod";
import { audit } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { branchTarget, departmentTarget, isUniqueViolation, reachCompanyIds, reachOf } from "../organization/scope";
import { type SubjectDetail, ensureDefaultDefinition, registerSubject, startWorkflow } from "../workflow";
import { day, employeeFor, employeeTarget, iso, isoOrNull, positionsOf, todayOf } from "./access";
import { syncContractDocument } from "./identity-documents";
import {
  assertEmployeeCapacity,
  assertPlacement,
  employmentData,
  fullNameAr,
  fullNameEn,
  lockReporting,
  placeNames,
  placementTarget,
} from "./employees";

// ---------------------------------------------------------------------------------------
// Approvals (D45, MODULES O subjects): probation decisions, promotion, transfer, resignation
// and termination go through the workflow. Hire and rehire are applied directly.
// ---------------------------------------------------------------------------------------

/** Workflow subject types: one per event, so each can have its own flow (MODULES O). */
export const EVENT_SUBJECTS = {
  confirmation: "employee_confirmation",
  probation_extension: "employee_probation_extension",
  promotion: "employee_promotion",
  transfer: "employee_transfer",
  resignation: "employee_resignation",
  termination: "employee_termination",
} as const;
type ApprovedEventType = keyof typeof EVENT_SUBJECTS;

const PRESET_NAMES: Record<ApprovedEventType, { nameAr: string; nameEn: string }> = {
  confirmation: { nameAr: "تثبيت الموظف", nameEn: "Employee confirmation" },
  probation_extension: { nameAr: "تمديد فترة التجربة", nameEn: "Probation extension" },
  resignation: { nameAr: "الاستقالة", nameEn: "Resignation" },
  termination: { nameAr: "إنهاء الخدمة", nameEn: "Termination" },
  promotion: { nameAr: "ترقية الموظف", nameEn: "Employee promotion" },
  transfer: { nameAr: "نقل الموظف", nameEn: "Employee transfer" },
};

/** What each event stores in employee_event.payload (schema_version 1). */
const payloads = {
  confirmation: z.object({ periodId: z.uuid() }),
  probation_extension: z.object({ periodId: z.uuid(), previousEndDate: z.string(), newEndDate: z.string() }),
  exit: z.object({
    periodId: z.uuid(),
    noticeGivenOn: z.string(),
    lastWorkingDay: z.string(),
    exitDate: z.string(),
    exitType: z.enum(EXIT_TYPES),
    reason: z.string(),
  }),
  /** Promotion or transfer: the new employment record, from the event's effective date. */
  change: z.object({
    periodId: z.uuid(),
    companyId: z.uuid(),
    branchId: z.uuid(),
    departmentId: z.uuid(),
    teamId: z.uuid().nullable(),
    positionId: z.uuid().nullable(),
    designationId: z.uuid().nullable(),
    gradeId: z.uuid().nullable(),
    employeeCategoryId: z.uuid().nullable(),
    managerEmployeeId: z.uuid().nullable(),
    employmentType: z.enum(["full_time", "part_time", "temporary"]),
    workCalendarId: z.uuid().nullable(),
  }),
};

/**
 * The preset flow (MODULES O "preset flows"): the employee's manager, then HR admins. Nobody
 * found at a step falls back to HR admins, then account owners; the requester never approves
 * their own request.
 */
async function presetSteps(tx: Tx, tenantId: string): Promise<Step[]> {
  const hrAdmin = await tx.role.findFirst({
    where: { tenantId, templateCode: "hr_admin", active: true },
    select: { id: true },
  });
  const fallback = hrAdmin ? { fallbackRoleId: hrAdmin.id } : {};
  const steps: Step[] = [{ resolver: { kind: "manager", levels: 1 }, mode: "single", ...fallback }];
  if (hrAdmin) steps.push({ resolver: { kind: "role", roleId: hrAdmin.id }, mode: "single" });
  return steps;
}

/** The employee's open (or last) period, locked. */
async function openPeriod(tx: Tx, tenantId: string, employeeId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id::text AS id FROM employment_period
     WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid
     ORDER BY hire_date DESC LIMIT 1 FOR UPDATE`;
  if (!rows[0]) throw new DomainError("BUSINESS_RULE", "errors.employees.notEmployed");
  return tx.employmentPeriod.findUniqueOrThrow({ where: { id: rows[0].id } });
}

async function refreshStatus(tx: Tx, ctx: TenantContext, employeeId: string, periodId: string) {
  const p = await tx.employmentPeriod.findUniqueOrThrow({ where: { id: periodId } });
  const status = statusOn(
    {
      hireDate: iso(p.hireDate),
      probationEndDate: isoOrNull(p.probationEndDate),
      noticeGivenOn: isoOrNull(p.noticeGivenOn),
      exitDate: isoOrNull(p.exitDate),
    },
    todayOf(ctx),
  );
  await tx.employee.update({
    where: { id: employeeId },
    data: { status, updatedBy: ctx.userId, version: { increment: 1 } },
  });
}

/** Creates the pending event and its workflow instance; applies at once if nothing needs approving. */
async function submitForApproval(
  tx: Tx,
  ctx: TenantContext,
  input: {
    employeeId: string;
    type: ApprovedEventType;
    effectiveDate: string;
    payload: Record<string, unknown>;
    note: string | null;
    companyId: string | null;
    branchId: string | null;
  },
): Promise<{ eventId: string; status: "pending" | "applied" }> {
  let eventId: string;
  try {
    const event = await tx.employeeEvent.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId: input.employeeId,
        type: input.type,
        effectiveDate: day(input.effectiveDate),
        payload: input.payload as Prisma.InputJsonValue,
        note: input.note,
        status: "pending",
        requestedBy: ctx.membershipId,
      },
      select: { id: true },
    });
    eventId = event.id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new DomainError("CONFLICT", "errors.employees.eventPending");
    throw error;
  }
  const subjectType = EVENT_SUBJECTS[input.type];
  await ensureDefaultDefinition(tx, ctx, {
    subjectType,
    ...PRESET_NAMES[input.type],
    steps: await presetSteps(tx, ctx.tenantId),
  });
  const started = await startWorkflow(tx, ctx, {
    subjectType,
    subjectId: eventId,
    attrs: { companyId: input.companyId, branchId: input.branchId, eventType: input.type },
    employeeId: input.employeeId,
    companyId: input.companyId,
  });
  await tx.employeeEvent.update({ where: { id: eventId }, data: { workflowInstanceId: started.instanceId } });
  await audit(tx, ctx, {
    action: `employee.${input.type}_submit`,
    entityType: "employee",
    entityId: input.employeeId,
    changes: { eventId, effectiveDate: input.effectiveDate },
  });
  if (started.status === "approved") {
    await applyApprovedEvent(tx, ctx, eventId);
    return { eventId, status: "applied" };
  }
  return { eventId, status: "pending" };
}

/** Applies an approved event's changes in the approver's transaction (MODULES O onFinished). */
async function applyApprovedEvent(tx: Tx, ctx: TenantContext, eventId: string): Promise<void> {
  const event = await tx.employeeEvent.findFirst({ where: { tenantId: ctx.tenantId, id: eventId } });
  if (!event || event.status !== "pending") return;
  const effective = iso(event.effectiveDate);
  let periodId: string;
  switch (event.type) {
    case "confirmation": {
      const p = payloads.confirmation.parse(event.payload);
      periodId = p.periodId;
      const period = await tx.employmentPeriod.findUniqueOrThrow({ where: { id: p.periodId } });
      // Confirmed from the effective date: probation ended the day before.
      const end = addDays(effective, -1);
      await tx.employmentPeriod.update({
        where: { id: period.id },
        data: { probationEndDate: end >= iso(period.hireDate) ? day(end) : null, version: { increment: 1 } },
      });
      break;
    }
    case "probation_extension": {
      const p = payloads.probation_extension.parse(event.payload);
      periodId = p.periodId;
      await tx.employmentPeriod.update({
        where: { id: p.periodId },
        data: { probationEndDate: day(p.newEndDate), version: { increment: 1 } },
      });
      break;
    }
    case "resignation":
    case "termination": {
      const p = payloads.exit.parse(event.payload);
      periodId = p.periodId;
      await applyExit(tx, ctx, event.employeeId, p);
      break;
    }
    case "promotion":
    case "transfer": {
      const p = payloads.change.parse(event.payload);
      periodId = p.periodId;
      await applyChange(tx, ctx, { id: event.id, type: event.type, employeeId: event.employeeId }, effective, p);
      break;
    }
    default:
      return;
  }
  await tx.employeeEvent.update({
    where: { id: event.id },
    data: { status: "applied", appliedAt: ctx.now() },
  });
  await refreshStatus(tx, ctx, event.employeeId, periodId);
  await audit(tx, ctx, {
    action: `employee.${event.type}_apply`,
    entityType: "employee",
    entityId: event.employeeId,
    changes: { eventId: event.id, effectiveDate: effective },
  });
}

/**
 * The exit (D45): dates, type and reason on the period; the employment record ends with the
 * exit date and later (future-dated) records are withdrawn; the active contract ends. The
 * settlement is Phase 12.
 */
async function applyExit(tx: Tx, ctx: TenantContext, employeeId: string, p: z.infer<typeof payloads.exit>) {
  const end = day(addDays(p.exitDate, 1));
  await tx.employmentPeriod.update({
    where: { id: p.periodId },
    data: {
      noticeGivenOn: day(p.noticeGivenOn),
      lastWorkingDay: day(p.lastWorkingDay),
      exitDate: day(p.exitDate),
      exitType: p.exitType,
      exitReason: p.reason,
      version: { increment: 1 },
    },
  });
  await tx.employmentRecord.deleteMany({
    where: { tenantId: ctx.tenantId, employeeId, periodId: p.periodId, effectiveFrom: { gte: end } },
  });
  await tx.employmentRecord.updateMany({
    where: {
      tenantId: ctx.tenantId,
      employeeId,
      periodId: p.periodId,
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: end } }],
    },
    data: { effectiveTo: end },
  });
  const contract = await tx.contract.findFirst({ where: { tenantId: ctx.tenantId, employeeId, status: "active" } });
  if (contract) {
    const endDate = contract.endDate && iso(contract.endDate) < p.exitDate ? contract.endDate : day(p.exitDate);
    await tx.contract.update({
      where: { id: contract.id },
      data: { status: "ended", endDate, version: { increment: 1 } },
    });
  }
  await syncContractDocument(tx, ctx, employeeId);
}

const eventHandler = {
  linkPath: (eventId: string) => `/employees/events/${eventId}`,
  describe: async (tx: Tx, ctx: TenantContext, eventId: string): Promise<SubjectDetail[]> => {
    const event = await tx.employeeEvent.findFirst({
      where: { tenantId: ctx.tenantId, id: eventId },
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
      },
    });
    if (!event) return [];
    const e = event.employee;
    const details: SubjectDetail[] = [
      {
        label: "employees.fields.employee",
        value: `${e.employeeNumber} · ${fullNameAr(e)} · ${fullNameEn(e)}`,
        kind: "text",
      },
      { label: "employees.events.effectiveDate", value: iso(event.effectiveDate), kind: "date" },
    ];
    if (event.type === "probation_extension") {
      const p = payloads.probation_extension.safeParse(event.payload);
      if (p.success) {
        details.push({ label: "employees.events.previousEnd", value: p.data.previousEndDate, kind: "date" });
        details.push({ label: "employees.events.newEnd", value: p.data.newEndDate, kind: "date" });
      }
    }
    if (event.type === "resignation" || event.type === "termination") {
      const p = payloads.exit.safeParse(event.payload);
      if (p.success) {
        details.push(
          { label: "employees.exit.noticeGivenOn", value: p.data.noticeGivenOn, kind: "date" },
          { label: "employees.exit.lastWorkingDay", value: p.data.lastWorkingDay, kind: "date" },
          { label: "employees.exit.exitDate", value: p.data.exitDate, kind: "date" },
          { label: "employees.exit.exitType", value: `employees.exitTypes.${p.data.exitType}`, kind: "key" },
          { label: "employees.exit.reason", value: p.data.reason, kind: "text" },
        );
      }
    }
    if (event.type === "promotion" || event.type === "transfer") {
      const p = payloads.change.safeParse(event.payload);
      if (p.success) {
        const n = await placeNames(tx, ctx.tenantId, [p.data]);
        const named = (label: string, row: { nameAr: string; nameEn: string } | undefined) => {
          if (row)
            details.push({ label: `employees.fields.${label}`, value: `${row.nameAr} · ${row.nameEn}`, kind: "text" });
        };
        named("company", n.companies.get(p.data.companyId));
        named("branch", n.branches.get(p.data.branchId));
        named("department", n.departments.get(p.data.departmentId));
        if (p.data.teamId) named("team", n.teams.get(p.data.teamId));
        if (p.data.positionId) named("position", n.positions.get(p.data.positionId));
        if (p.data.designationId) named("designation", n.designations.get(p.data.designationId));
        if (p.data.gradeId) named("grade", n.grades.get(p.data.gradeId));
        if (p.data.managerEmployeeId) named("manager", n.managers.get(p.data.managerEmployeeId));
      }
    }
    if (event.note) details.push({ label: "employees.events.note", value: event.note, kind: "text" });
    return details;
  },
  onFinished: async (
    tx: Tx,
    ctx: TenantContext,
    finished: { subjectId: string; status: "approved" | "rejected" | "cancelled" | "changes_requested" },
  ) => {
    if (finished.status === "approved") return applyApprovedEvent(tx, ctx, finished.subjectId);
    if (finished.status === "changes_requested") return;
    await tx.employeeEvent.updateMany({
      where: { tenantId: ctx.tenantId, id: finished.subjectId, status: "pending" },
      data: { status: finished.status },
    });
  },
};
for (const subjectType of Object.values(EVENT_SUBJECTS)) registerSubject(subjectType, eventHandler);

// --- Submissions ------------------------------------------------------------------------

/** Confirmation: probation ends the day before the effective date (through the workflow). */
export async function submitConfirmation(
  db: DbClient,
  ctx: TenantContext,
  input: { employeeId: string; effectiveDate: string; note: string | null },
) {
  return inTenant(db, ctx, async (tx) => {
    const { employee, position } = await employeeFor(tx, ctx, input.employeeId, "employee.lifecycle.manage", true);
    const period = await openPeriod(tx, ctx.tenantId, employee.id);
    if (period.exitDate || period.noticeGivenOn || !period.probationEndDate) {
      throw new DomainError("BUSINESS_RULE", "errors.employees.notOnProbation");
    }
    const hire = iso(period.hireDate);
    if (input.effectiveDate <= hire || input.effectiveDate > addDays(iso(period.probationEndDate), 1)) {
      throw new DomainError("BUSINESS_RULE", "errors.employees.confirmationDate", {
        from: addDays(hire, 1),
        to: addDays(iso(period.probationEndDate), 1),
      });
    }
    return submitForApproval(tx, ctx, {
      employeeId: employee.id,
      type: "confirmation",
      effectiveDate: input.effectiveDate,
      payload: { periodId: period.id },
      note: input.note,
      companyId: position?.companyId ?? null,
      branchId: position?.branchId ?? null,
    });
  });
}

/** Extension (CALCULATIONS §10 row 9): a later end date, at most 180 days in total. */
export async function submitProbationExtension(
  db: DbClient,
  ctx: TenantContext,
  input: { employeeId: string; newEndDate: string; note: string },
) {
  return inTenant(db, ctx, async (tx) => {
    const { employee, position } = await employeeFor(tx, ctx, input.employeeId, "employee.lifecycle.manage", true);
    const period = await openPeriod(tx, ctx.tenantId, employee.id);
    const current = isoOrNull(period.probationEndDate);
    if (period.exitDate || period.noticeGivenOn || !current || current < todayOf(ctx)) {
      throw new DomainError("BUSINESS_RULE", "errors.employees.notOnProbation");
    }
    if (input.newEndDate <= current) throw new DomainError("BUSINESS_RULE", "errors.employees.extensionDate");
    if (probationLength(iso(period.hireDate), input.newEndDate) > PROBATION_MAX_DAYS) {
      throw new DomainError("BUSINESS_RULE", "errors.employees.probationTooLong", { max: PROBATION_MAX_DAYS });
    }
    return submitForApproval(tx, ctx, {
      employeeId: employee.id,
      type: "probation_extension",
      effectiveDate: addDays(current, 1),
      payload: { periodId: period.id, previousEndDate: current, newEndDate: input.newEndDate },
      note: input.note,
      companyId: position?.companyId ?? null,
      branchId: position?.branchId ?? null,
    });
  });
}

/** Resignation or termination (D45), through the workflow. */
export async function submitExit(db: DbClient, ctx: TenantContext, input: ExitInput) {
  return inTenant(db, ctx, async (tx) => {
    const { employee, position } = await employeeFor(tx, ctx, input.employeeId, "employee.lifecycle.manage", true);
    const period = await openPeriod(tx, ctx.tenantId, employee.id);
    if (period.exitDate) throw new DomainError("BUSINESS_RULE", "errors.employees.alreadyLeaving");
    const hire = iso(period.hireDate);
    if (input.noticeGivenOn < hire || input.lastWorkingDay < hire || input.exitDate < hire) {
      throw new DomainError("BUSINESS_RULE", "errors.employees.beforeHire");
    }
    return submitForApproval(tx, ctx, {
      employeeId: employee.id,
      type: input.kind,
      effectiveDate: input.exitDate,
      payload: {
        periodId: period.id,
        noticeGivenOn: input.noticeGivenOn,
        lastWorkingDay: input.lastWorkingDay,
        exitDate: input.exitDate,
        exitType: input.exitType,
        reason: input.reason,
      },
      note: null,
      companyId: position?.companyId ?? null,
      branchId: position?.branchId ?? null,
    });
  });
}

/** An event, for its page (the workflow's link). Visible to those who may see the employee's history. */
export async function getEvent(db: DbClient, ctx: TenantContext, eventId: string) {
  return inTenant(db, ctx, async (tx) => {
    const event = await tx.employeeEvent.findFirst({ where: { tenantId: ctx.tenantId, id: eventId } });
    if (!event) throw new DomainError("NOT_FOUND");
    await employeeFor(tx, ctx, event.employeeId, "employee.view");
    return {
      id: event.id,
      employeeId: event.employeeId,
      type: event.type,
      status: event.status,
      effectiveDate: iso(event.effectiveDate),
      workflowInstanceId: event.workflowInstanceId,
      details: await eventHandler.describe(tx, ctx, event.id),
    };
  });
}

// ---------------------------------------------------------------------------------------
// Promotion and transfer: effective-dated (MODULES E AC2), approved through the workflow
// ---------------------------------------------------------------------------------------

/**
 * The record a change from `eff` replaces. Past dates are allowed (payroll locks arrive in
 * Phase 11); a later change already in place must be withdrawn first, so records never overlap
 * or leave gaps. Checked when the change is asked for and again when it is applied.
 */
async function recordToReplace(
  tx: Tx,
  ctx: TenantContext,
  employeeId: string,
  period: { id: string; hireDate: Date; exitDate: Date | null },
  eff: string,
) {
  if (eff < iso(period.hireDate) || (period.exitDate && eff > iso(period.exitDate))) {
    throw new DomainError("BUSINESS_RULE", "errors.employees.outsidePeriod");
  }
  const later = await tx.employmentRecord.count({
    where: { tenantId: ctx.tenantId, employeeId, periodId: period.id, effectiveFrom: { gt: day(eff) } },
  });
  if (later > 0) throw new DomainError("BUSINESS_RULE", "errors.employees.laterChange");
  const current = await tx.employmentRecord.findFirst({
    where: {
      tenantId: ctx.tenantId,
      employeeId,
      periodId: period.id,
      effectiveFrom: { lte: day(eff) },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: day(eff) } }],
    },
  });
  if (!current) throw new DomainError("BUSINESS_RULE", "errors.employees.outsidePeriod");
  if (iso(current.effectiveFrom) === eff) throw new DomainError("BUSINESS_RULE", "errors.employees.sameDateChange");
  return current;
}

/**
 * Asks for a promotion or transfer: a new employment record from the effective date, applied
 * when the workflow approves it (D45). The placement is checked now and again on approval.
 */
export async function changeEmployment(db: DbClient, ctx: TenantContext, input: EmploymentChangeInput) {
  return inTenant(db, ctx, async (tx) => {
    const { employee, position } = await employeeFor(tx, ctx, input.employeeId, "employee.lifecycle.manage", true);
    requirePermission(ctx, "employee.lifecycle.manage", await placementTarget(tx, ctx.tenantId, input));
    const period = await openPeriod(tx, ctx.tenantId, employee.id);
    const eff = input.effectiveDate;
    await recordToReplace(tx, ctx, employee.id, period, eff);
    await lockReporting(tx, ctx.tenantId);
    await assertPlacement(tx, ctx, input, eff, employee.id);
    return submitForApproval(tx, ctx, {
      employeeId: employee.id,
      type: input.type,
      effectiveDate: eff,
      payload: { periodId: period.id, ...employmentData(input) },
      note: input.note,
      companyId: position?.companyId ?? input.companyId,
      branchId: position?.branchId ?? input.branchId,
    });
  });
}

/** Applies an approved promotion or transfer, if it still fits the employee's records. */
async function applyChange(
  tx: Tx,
  ctx: TenantContext,
  event: { id: string; type: string; employeeId: string },
  eff: string,
  p: z.infer<typeof payloads.change>,
) {
  const period = await openPeriod(tx, ctx.tenantId, event.employeeId);
  if (period.id !== p.periodId) throw new DomainError("BUSINESS_RULE", "errors.employees.outsidePeriod");
  const current = await recordToReplace(tx, ctx, event.employeeId, period, eff);
  await lockReporting(tx, ctx.tenantId);
  const { periodId: _periodId, ...placement } = p;
  await assertPlacement(tx, ctx, placement, eff, event.employeeId);
  await tx.employmentRecord.update({ where: { id: current.id }, data: { effectiveTo: day(eff) } });
  await tx.employmentRecord.create({
    data: {
      tenantId: ctx.tenantId,
      employeeId: event.employeeId,
      periodId: period.id,
      effectiveFrom: day(eff),
      effectiveTo: current.effectiveTo,
      ...employmentData(placement),
      eventId: event.id,
    },
  });
  await audit(tx, ctx, {
    action: `employee.${event.type}`,
    entityType: "employee",
    entityId: event.employeeId,
    changes: {
      eventId: event.id,
      effectiveDate: eff,
      companyId: [current.companyId, p.companyId],
      branchId: [current.branchId, p.branchId],
      departmentId: [current.departmentId, p.departmentId],
      positionId: [current.positionId, p.positionId],
      designationId: [current.designationId, p.designationId],
      gradeId: [current.gradeId, p.gradeId],
      managerEmployeeId: [current.managerEmployeeId, p.managerEmployeeId],
    },
  });
}

/**
 * Withdraws an approved promotion or transfer that hasn't taken effect yet (the latest one
 * only). One still waiting for approval is withdrawn by cancelling its request.
 */
export async function withdrawEmploymentChange(db: DbClient, ctx: TenantContext, eventId: string) {
  await inTenant(db, ctx, async (tx) => {
    const event = await tx.employeeEvent.findFirst({ where: { tenantId: ctx.tenantId, id: eventId } });
    if (!event) throw new DomainError("NOT_FOUND");
    const { employee } = await employeeFor(tx, ctx, event.employeeId, "employee.lifecycle.manage", true);
    if ((event.type !== "promotion" && event.type !== "transfer") || event.status !== "applied") {
      throw new DomainError("BUSINESS_RULE", "errors.employees.notWithdrawable");
    }
    if (iso(event.effectiveDate) <= todayOf(ctx))
      throw new DomainError("BUSINESS_RULE", "errors.employees.notWithdrawable");
    const record = await tx.employmentRecord.findFirst({ where: { tenantId: ctx.tenantId, eventId: event.id } });
    if (!record) throw new DomainError("BUSINESS_RULE", "errors.employees.notWithdrawable");
    const later = await tx.employmentRecord.count({
      where: { tenantId: ctx.tenantId, employeeId: employee.id, effectiveFrom: { gt: record.effectiveFrom } },
    });
    if (later > 0) throw new DomainError("BUSINESS_RULE", "errors.employees.laterChange");
    await tx.employmentRecord.delete({ where: { id: record.id } });
    await tx.employmentRecord.updateMany({
      where: {
        tenantId: ctx.tenantId,
        employeeId: employee.id,
        periodId: record.periodId,
        effectiveTo: record.effectiveFrom,
      },
      data: { effectiveTo: record.effectiveTo },
    });
    await tx.employeeEvent.update({ where: { id: event.id }, data: { status: "cancelled" } });
    await audit(tx, ctx, {
      action: `employee.${event.type}_withdraw`,
      entityType: "employee",
      entityId: employee.id,
      changes: { eventId: event.id, effectiveDate: iso(event.effectiveDate) },
    });
  });
}

// ---------------------------------------------------------------------------------------
// Rehire (MODULES E): a new period on the same person; earlier periods stay unchanged
// ---------------------------------------------------------------------------------------

export async function rehireEmployee(db: DbClient, ctx: TenantContext, input: RehireInput) {
  return inTenant(db, ctx, async (tx) => {
    const { employee } = await employeeFor(tx, ctx, input.employeeId, "employee.lifecycle.manage", true);
    requirePermission(ctx, "employee.lifecycle.manage", await placementTarget(tx, ctx.tenantId, input));
    const last = await openPeriod(tx, ctx.tenantId, employee.id);
    if (employee.status !== "exited" || !last.exitDate || iso(last.exitDate) >= input.hireDate) {
      throw new DomainError("BUSINESS_RULE", "errors.employees.notExited");
    }
    await lockReporting(tx, ctx.tenantId);
    await assertPlacement(tx, ctx, input, input.hireDate, employee.id);
    await assertEmployeeCapacity(tx, ctx, 1);
    const probationEndDate = probationEnd(input.hireDate, input.probationDays);
    const period = await tx.employmentPeriod.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId: employee.id,
        hireDate: day(input.hireDate),
        probationEndDate: probationEndDate ? day(probationEndDate) : null,
      },
      select: { id: true },
    });
    const event = await tx.employeeEvent.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId: employee.id,
        type: "rehire",
        effectiveDate: day(input.hireDate),
        payload: { ...employmentData(input), periodId: period.id } as Prisma.InputJsonValue,
        note: input.note,
        status: "applied",
        requestedBy: ctx.membershipId,
        appliedAt: ctx.now(),
      },
      select: { id: true },
    });
    await tx.employmentRecord.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId: employee.id,
        periodId: period.id,
        effectiveFrom: day(input.hireDate),
        ...employmentData(input),
        eventId: event.id,
      },
    });
    await tx.contract.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId: employee.id,
        periodId: period.id,
        type: input.contractType,
        startDate: day(input.hireDate),
        endDate: input.contractEndDate ? day(input.contractEndDate) : null,
        probationDays: input.probationDays,
        noticeDaysEmployee: input.noticeDaysEmployee,
        noticeDaysEmployer: input.noticeDaysEmployer,
        createdBy: ctx.userId,
      },
    });
    await syncContractDocument(tx, ctx, employee.id);
    await refreshStatus(tx, ctx, employee.id, period.id);
    await audit(tx, ctx, {
      action: "employee.rehire",
      entityType: "employee",
      entityId: employee.id,
      changes: { hireDate: input.hireDate, periodId: period.id },
    });
    return { periodId: period.id };
  });
}

// ---------------------------------------------------------------------------------------
// Branch managers, department heads, team leads (D41, deferred from Phase 7)
// ---------------------------------------------------------------------------------------

/**
 * Sets or clears the manager, head or lead. The person must be employed in the unit's company
 * today. Department heads are found by the workflow's department-head resolver.
 */
export async function setOrgHead(db: DbClient, ctx: TenantContext, input: OrgHeadInput): Promise<void> {
  const code = input.kind === "branch" ? "branch.manage" : "org.structure.manage";
  requirePermission(ctx, code);
  await inTenant(db, ctx, async (tx) => {
    let companyId: string;
    let before: string | null;
    if (input.kind === "branch") {
      const b = await tx.branch.findFirst({ where: { tenantId: ctx.tenantId, id: input.id } });
      if (!b) throw new DomainError("NOT_FOUND");
      requirePermission(ctx, code, branchTarget(b));
      companyId = b.companyId;
      before = b.managerEmployeeId;
    } else if (input.kind === "department") {
      const d = await tx.department.findFirst({ where: { tenantId: ctx.tenantId, id: input.id } });
      if (!d) throw new DomainError("NOT_FOUND");
      requirePermission(ctx, code, await departmentTarget(tx, ctx.tenantId, d));
      companyId = d.companyId;
      before = d.headEmployeeId;
    } else {
      const t = await tx.team.findFirst({
        where: { tenantId: ctx.tenantId, id: input.id },
        include: { department: true },
      });
      if (!t) throw new DomainError("NOT_FOUND");
      requirePermission(ctx, code, await departmentTarget(tx, ctx.tenantId, t.department));
      companyId = t.department.companyId;
      before = t.leadEmployeeId;
    }
    if (input.employeeId) {
      const e = await tx.employee.findFirst({
        where: { tenantId: ctx.tenantId, id: input.employeeId, deletedAt: null, status: { not: "exited" } },
        select: { id: true },
      });
      // Another tenant's employee reads as missing (MODULES AC-X1).
      if (!e && (await tx.employee.count({ where: { tenantId: ctx.tenantId, id: input.employeeId } })) === 0) {
        throw new DomainError("NOT_FOUND");
      }
      const where = e ? (await positionsOf(tx, ctx.tenantId, [e.id], todayOf(ctx))).get(e.id) : undefined;
      if (!e || where?.companyId !== companyId) {
        throw new DomainError("VALIDATION", "errors.validation.summary", undefined, {
          employeeId: ["errors.employees.notInCompany"],
        });
      }
    }
    const data = { updatedBy: ctx.userId, version: { increment: 1 } };
    if (input.kind === "branch")
      await tx.branch.update({ where: { id: input.id }, data: { ...data, managerEmployeeId: input.employeeId } });
    else if (input.kind === "department")
      await tx.department.update({ where: { id: input.id }, data: { ...data, headEmployeeId: input.employeeId } });
    else await tx.team.update({ where: { id: input.id }, data: { leadEmployeeId: input.employeeId } });
    await audit(tx, ctx, {
      action: `${input.kind}.head_set`,
      entityType: input.kind,
      entityId: input.id,
      changes: { employeeId: [before, input.employeeId] },
    });
  });
}

export type HeadPerson = { id: string; number: string; nameAr: string; nameEn: string };

const HEAD_READERS = ["branch.view", "kiosk.manage", "org.structure.view", "org.chart.view"] as const;

/**
 * Who manages each branch, heads each department and leads each team of a company: names and
 * numbers only, for those who may see the company's structure (the org chart shows as much).
 */
export async function orgHeads(
  db: DbClient,
  ctx: TenantContext,
  companyId: string,
): Promise<{
  branches: Record<string, HeadPerson>;
  departments: Record<string, HeadPerson>;
  teams: Record<string, HeadPerson>;
}> {
  if (!HEAD_READERS.some((c) => allows(ctx, c))) requirePermission(ctx, "org.structure.view");
  return inTenant(db, ctx, async (tx) => {
    const companyIds = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, HEAD_READERS));
    if (companyIds !== null && !companyIds.includes(companyId)) throw new DomainError("NOT_FOUND");
    if ((await tx.company.count({ where: { tenantId: ctx.tenantId, id: companyId } })) === 0) {
      throw new DomainError("NOT_FOUND");
    }
    const t = ctx.tenantId;
    const [branches, departments, teams] = await Promise.all([
      tx.branch.findMany({
        where: { tenantId: t, companyId, managerEmployeeId: { not: null } },
        select: { id: true, managerEmployeeId: true },
      }),
      tx.department.findMany({
        where: { tenantId: t, companyId, headEmployeeId: { not: null } },
        select: { id: true, headEmployeeId: true },
      }),
      tx.team.findMany({
        where: { tenantId: t, department: { companyId }, leadEmployeeId: { not: null } },
        select: { id: true, leadEmployeeId: true },
      }),
    ]);
    const ids = [
      ...branches.map((b) => b.managerEmployeeId!),
      ...departments.map((d) => d.headEmployeeId!),
      ...teams.map((x) => x.leadEmployeeId!),
    ];
    const people = await tx.employee.findMany({
      where: { tenantId: t, id: { in: [...new Set(ids)] } },
      select: {
        id: true,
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
    });
    const byId = new Map(
      people.map((e) => [e.id, { id: e.id, number: e.employeeNumber, nameAr: fullNameAr(e), nameEn: fullNameEn(e) }]),
    );
    const pick = <T>(rows: T[], key: (r: T) => [string, string]) =>
      Object.fromEntries(
        rows.flatMap((r) => {
          const [id, person] = key(r);
          const found = byId.get(person);
          return found ? [[id, found]] : [];
        }),
      );
    return {
      branches: pick(branches, (b) => [b.id, b.managerEmployeeId!]),
      departments: pick(departments, (d) => [d.id, d.headEmployeeId!]),
      teams: pick(teams, (x) => [x.id, x.leadEmployeeId!]),
    };
  });
}

// ---------------------------------------------------------------------------------------
// People org chart with an as-of date (D41)
// ---------------------------------------------------------------------------------------

export type ChartPerson = {
  id: string;
  number: string;
  nameAr: string;
  nameEn: string;
  managerId: string | null;
  designation: { nameAr: string; nameEn: string } | null;
  departmentId: string;
  department: { nameAr: string; nameEn: string } | null;
  branch: { id: string; nameAr: string; nameEn: string };
};

/**
 * Who worked in the company on the date, and who they reported to then: names, job titles and
 * departments only (org.chart.view). A manager outside the company on that date makes the
 * person a root of the chart.
 */
export async function peopleChart(
  db: DbClient,
  ctx: TenantContext,
  input: { companyId: string; asOf: string },
): Promise<ChartPerson[]> {
  requirePermission(ctx, "org.chart.view");
  return inTenant(db, ctx, async (tx) => {
    const companyIds = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, ["org.chart.view"]));
    if (companyIds !== null && !companyIds.includes(input.companyId)) throw new DomainError("NOT_FOUND");
    if ((await tx.company.count({ where: { tenantId: ctx.tenantId, id: input.companyId } })) === 0) {
      throw new DomainError("NOT_FOUND");
    }
    const rows = await tx.employmentRecord.findMany({
      where: {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        effectiveFrom: { lte: day(input.asOf) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: day(input.asOf) } }],
        employee: { deletedAt: null },
      },
      select: {
        managerEmployeeId: true,
        employee: {
          select: {
            id: true,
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
        designation: { select: { nameAr: true, nameEn: true } },
        departmentId: true,
        department: { select: { nameAr: true, nameEn: true } },
        branch: { select: { id: true, nameAr: true, nameEn: true } },
      },
      orderBy: { employee: { employeeNumber: "asc" } },
    });
    const present = new Set(rows.map((r) => r.employee.id));
    return rows.map((r) => ({
      id: r.employee.id,
      number: r.employee.employeeNumber,
      nameAr: fullNameAr(r.employee),
      nameEn: fullNameEn(r.employee),
      managerId: r.managerEmployeeId && present.has(r.managerEmployeeId) ? r.managerEmployeeId : null,
      designation: r.designation,
      departmentId: r.departmentId,
      department: r.department,
      branch: r.branch,
    }));
  });
}

/** For the employee page: the target, used by the UI to decide which actions to offer. */
export async function lifecycleState(db: DbClient, ctx: TenantContext, employeeId: string) {
  return inTenant(db, ctx, async (tx) => {
    const { employee } = await employeeFor(tx, ctx, employeeId, "employee.lifecycle.manage");
    const period = await tx.employmentPeriod.findFirst({
      where: { tenantId: ctx.tenantId, employeeId: employee.id },
      orderBy: { hireDate: "desc" },
    });
    const pending = await tx.employeeEvent.findFirst({
      where: { tenantId: ctx.tenantId, employeeId: employee.id, status: { in: ["pending", "approved"] } },
      select: { id: true, type: true, workflowInstanceId: true },
    });
    const { target } = await employeeTarget(tx, ctx, employee.id);
    return {
      status: employee.status,
      pending,
      onProbation:
        !!period?.probationEndDate &&
        !period.exitDate &&
        !period.noticeGivenOn &&
        iso(period.probationEndDate) >= todayOf(ctx),
      hireDate: period ? iso(period.hireDate) : null,
      probationEndDate: isoOrNull(period?.probationEndDate),
      exited: employee.status === "exited",
      leaving: !!period?.exitDate && employee.status !== "exited",
      target,
    };
  });
}
