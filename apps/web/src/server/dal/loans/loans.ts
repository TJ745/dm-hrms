import "server-only";
import {
  Decimal,
  addPeriodMonths,
  deferInstallments,
  installmentOverCap,
  installmentSchedule,
} from "@dmhr/business-logic";
import { payrollSettingsOn } from "@dmhr/attendance";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import type { PermissionCode } from "@dmhr/permissions";
import type { Step } from "@dmhr/workflows";
import { DOCUMENT_MAX_BYTES, type LoanChangeInput, type LoanRequestInput } from "@dmhr/validation";
import { audit } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import {
  day,
  employeeTarget,
  findEmployee,
  iso,
  listFilter,
  may,
  positionsOf,
  positionsSql,
  todayOf,
} from "../employees/access";
import { activateFile, createPendingFile, presignUpload, signedLink, verifyPendingFile } from "../files";
import { reachCompanyIds, reachOf } from "../organization/scope";
import { assertPeriodOpen, financeSteps, markRunsStale } from "../payroll/runs";
import {
  type SubjectDetail,
  cancelInstance,
  ensureDefaultDefinition,
  registerSubject,
  startWorkflow,
} from "../workflow";
import { type LoanTypeRow, requestableLoanTypes } from "./types";

/**
 * Loans and advances (MODULES K; CALCULATIONS §9; D59). An employee requests one for themself
 * (`self.loan.request`) or a `loan.manage` holder requests it for them; the manager, then the
 * Finance Approver approve it (HR admins when either is missing). The installment cap is checked
 * at the request: above it, the loan type refuses it or accepts it with the employee's signed
 * consent. Once disbursed, the schedule's installments are deducted by payroll. Deferring an
 * installment or settling early goes through the Finance Approver and creates a new schedule
 * version; paid installments never change.
 */

export const LOAN_SUBJECT = "loan_request";
export const LOAN_CHANGE_SUBJECT = "loan_schedule_change";
export const LOANS_PAGE = 50;

type LoanRecord = Prisma.LoanGetPayload<object>;
const money = (v: { toString(): string } | null | undefined) => new Decimal(v ? v.toString() : 0).toFixed(2);

// --- Access ----------------------------------------------------------------------------------------

/** Loads a loan the member may read: `loan.view`/`loan.manage` at the employee, or their own. */
async function readableLoan(tx: Tx, ctx: TenantContext, loanId: string) {
  const loan = await tx.loan.findFirst({ where: { tenantId: ctx.tenantId, id: loanId } });
  const codes: PermissionCode[] = ["loan.view", "loan.manage", "self.loan.view"];
  if (!codes.some((c) => allows(ctx, c))) requirePermission(ctx, "loan.view");
  if (!loan) throw new DomainError("NOT_FOUND");
  const own = ctx.employeeId !== null && loan.employeeId === ctx.employeeId && allows(ctx, "self.loan.view");
  const { target } = await employeeTarget(tx, ctx, loan.employeeId);
  const staff = may(ctx, "loan.view", target) || may(ctx, "loan.manage", target);
  if (!own && !staff) throw new DomainError("NOT_FOUND");
  return { loan, own, staff, canManage: may(ctx, "loan.manage", target) };
}

async function managedLoan(tx: Tx, ctx: TenantContext, loanId: string, lock = false): Promise<LoanRecord> {
  requirePermission(ctx, "loan.manage");
  if (lock)
    await tx.$queryRaw`SELECT id FROM loan WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${loanId}::uuid FOR UPDATE`;
  const loan = await tx.loan.findFirst({ where: { tenantId: ctx.tenantId, id: loanId } });
  if (!loan) throw new DomainError("NOT_FOUND");
  const { target } = await employeeTarget(tx, ctx, loan.employeeId);
  requirePermission(ctx, "loan.manage", target);
  return loan;
}

/** Who the request is for: oneself, or an employee in reach of `loan.manage`. */
async function requestFor(tx: Tx, ctx: TenantContext, employeeId: string | null | undefined) {
  if (!employeeId || employeeId === ctx.employeeId) {
    requirePermission(ctx, "self.loan.request");
    if (!ctx.employeeId) throw new DomainError("BUSINESS_RULE", "errors.attendance.noEmployee");
    return { employeeId: ctx.employeeId, onBehalf: false };
  }
  requirePermission(ctx, "loan.manage");
  await findEmployee(tx, ctx.tenantId, employeeId);
  const { target } = await employeeTarget(tx, ctx, employeeId);
  requirePermission(ctx, "loan.manage", target);
  return { employeeId, onBehalf: true };
}

// --- Wages and eligibility ------------------------------------------------------------------------

/** The fixed gross and LOAN_CAP wage of the salary in force on `date` (CALCULATIONS §1.2). */
async function wagesOn(tx: Tx, tenantId: string, employeeId: string, date: string) {
  const salary = await tx.employeeSalary.findFirst({
    where: {
      tenantId,
      employeeId,
      effectiveFrom: { lte: day(date) },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: day(date) } }],
    },
    include: { lines: true },
  });
  if (!salary) return null;
  const components = await tx.salaryComponent.findMany({
    where: { tenantId, id: { in: salary.lines.map((l) => l.componentId) } },
    select: { id: true, inFixedGross: true, inLoanCap: true },
  });
  const meta = new Map(components.map((c) => [c.id, c]));
  let fixedGross = new Decimal(0);
  let loanCap = new Decimal(0);
  for (const l of salary.lines) {
    const c = meta.get(l.componentId);
    if (c?.inFixedGross) fixedGross = fixedGross.plus(l.amount.toString());
    if (c?.inLoanCap) loanCap = loanCap.plus(l.amount.toString());
  }
  return { fixedGross, loanCap };
}

/** Whole months from the current employment's hire date to `date`. */
async function serviceMonths(tx: Tx, tenantId: string, employeeId: string, date: string): Promise<number | null> {
  const period = await tx.employmentPeriod.findFirst({
    where: {
      tenantId,
      employeeId,
      hireDate: { lte: day(date) },
      OR: [{ exitDate: null }, { exitDate: { gte: day(date) } }],
    },
    orderBy: { hireDate: "desc" },
  });
  if (!period) return null;
  const h = iso(period.hireDate);
  const months =
    (Number(date.slice(0, 4)) - Number(h.slice(0, 4))) * 12 + Number(date.slice(5, 7)) - Number(h.slice(5, 7));
  return Number(date.slice(8, 10)) < Number(h.slice(8, 10)) ? months - 1 : months;
}

const currentPeriod = (today: string) => today.slice(0, 7);

// --- Request ---------------------------------------------------------------------------------------

export type LoanRequestOptions = {
  employeeId: string;
  companyId: string;
  types: LoanTypeRow[];
  capPercent: number;
  loanCapWage: string | null;
  fixedGross: string | null;
  earliestPeriod: string;
};

/** What the request form needs: the company's loan types and the employee's cap. */
export async function loanRequestOptions(
  db: DbClient,
  ctx: TenantContext,
  employeeId?: string | null,
): Promise<LoanRequestOptions> {
  const facts = await inTenant(db, ctx, async (tx) => {
    const actor = await requestFor(tx, ctx, employeeId);
    const today = todayOf(ctx);
    const position = (await positionsOf(tx, ctx.tenantId, [actor.employeeId], today)).get(actor.employeeId);
    if (!position) throw new DomainError("BUSINESS_RULE", "errors.payroll.notEmployed");
    const settings = await payrollSettingsOn(tx, ctx.tenantId, position.companyId, today);
    const wages = await wagesOn(tx, ctx.tenantId, actor.employeeId, today);
    return { actor, position, settings, wages, today };
  });
  return {
    employeeId: facts.actor.employeeId,
    companyId: facts.position.companyId,
    types: await requestableLoanTypes(db, ctx, facts.position.companyId),
    capPercent: facts.settings.loanRecoveryCapPercent,
    loanCapWage: facts.wages ? facts.wages.loanCap.toFixed(2) : null,
    fixedGross: facts.wages ? facts.wages.fixedGross.toFixed(2) : null,
    earliestPeriod: currentPeriod(facts.today),
  };
}

export async function requestConsentUpload(
  db: DbClient,
  ctx: TenantContext,
  input: { fileName: string; contentType: string; size: number },
): Promise<{ fileId: string; uploadUrl: string }> {
  if (!allows(ctx, "self.loan.request")) requirePermission(ctx, "loan.manage");
  const file = await inTenant(db, ctx, (tx) =>
    createPendingFile(tx, ctx, {
      area: "documents",
      purpose: "loan_consent",
      fileName: input.fileName,
      contentType: input.contentType,
      size: input.size,
    }),
  );
  return { fileId: file.id, uploadUrl: await presignUpload(file, input.contentType, input.size) };
}

/** Manager, then the Finance Approver; HR admins when either is missing (D59). */
async function loanSteps(tx: Tx, tenantId: string): Promise<Step[]> {
  const [finance, hr] = await Promise.all([
    tx.role.findFirst({ where: { tenantId, templateCode: "finance_approver", active: true }, select: { id: true } }),
    tx.role.findFirst({ where: { tenantId, templateCode: "hr_admin", active: true }, select: { id: true } }),
  ]);
  const hrFallback = hr ? { fallbackRoleId: hr.id } : {};
  const steps: Step[] = [{ resolver: { kind: "manager", levels: 1 }, mode: "single", ...hrFallback }];
  if (finance) steps.push({ resolver: { kind: "role", roleId: finance.id }, mode: "single", ...hrFallback });
  else if (hr) steps.push({ resolver: { kind: "role", roleId: hr.id }, mode: "single" });
  return steps;
}

export async function requestLoan(
  db: DbClient,
  ctx: TenantContext,
  input: LoanRequestInput,
): Promise<{ loanId: string; status: "pending" | "approved"; overCap: boolean }> {
  // The consent file is checked before the transaction (it reads the object store).
  const consent = input.consentFileId
    ? await verifyPendingFile(db, ctx, {
        fileId: input.consentFileId,
        purpose: "loan_consent",
        maxBytes: DOCUMENT_MAX_BYTES,
      })
    : null;
  return inTenant(db, ctx, async (tx) => {
    const actor = await requestFor(tx, ctx, input.employeeId);
    const employeeId = actor.employeeId;
    await findEmployee(tx, ctx.tenantId, employeeId, true);
    const today = todayOf(ctx);
    const position = (await positionsOf(tx, ctx.tenantId, [employeeId], today)).get(employeeId);
    if (!position) throw new DomainError("BUSINESS_RULE", "errors.payroll.notEmployed");
    const type = await tx.loanType.findFirst({
      where: { tenantId: ctx.tenantId, id: input.loanTypeId, companyId: position.companyId, active: true },
    });
    if (!type) throw new DomainError("VALIDATION", undefined, undefined, { loanTypeId: ["errors.loans.type"] });

    const field = (name: string, key: string, params?: Record<string, string | number>): never => {
      throw new DomainError("VALIDATION", key, params, { [name]: [key] });
    };
    const principal = new Decimal(input.principal);
    if (input.installmentCount > type.maxInstallments)
      field("installmentCount", "errors.loans.tooManyInstallments", { max: type.maxInstallments });
    if (input.firstPeriod < currentPeriod(today)) field("firstPeriod", "errors.loans.pastPeriod");
    if (input.firstPeriod > addPeriodMonths(currentPeriod(today), 12)) field("firstPeriod", "errors.loans.farPeriod");
    const wages = await wagesOn(tx, ctx.tenantId, employeeId, today);
    if (!wages) throw new DomainError("BUSINESS_RULE", "errors.loans.noSalary");
    if (type.maxAmount && principal.gt(type.maxAmount.toString()))
      field("principal", "errors.loans.aboveMax", { max: money(type.maxAmount) });
    if (type.maxSalaryMultiple) {
      const max = wages.fixedGross.times(type.maxSalaryMultiple.toString()).toDecimalPlaces(2);
      if (principal.gt(max)) field("principal", "errors.loans.aboveMax", { max: max.toFixed(2) });
    }
    if (type.minServiceMonths > 0) {
      const months = await serviceMonths(tx, ctx.tenantId, employeeId, today);
      if (months === null || months < type.minServiceMonths)
        throw new DomainError("BUSINESS_RULE", "errors.loans.service", { months: type.minServiceMonths });
    }
    const open = await tx.loan.count({
      where: {
        tenantId: ctx.tenantId,
        employeeId,
        loanTypeId: type.id,
        status: { in: ["requested", "approved", "active"] },
      },
    });
    if (open >= type.maxConcurrent)
      throw new DomainError("BUSINESS_RULE", "errors.loans.concurrent", { max: type.maxConcurrent });

    // LN-02: the largest installment against the cap.
    const settings = await payrollSettingsOn(tx, ctx.tenantId, position.companyId, today);
    const schedule = installmentSchedule(principal, input.installmentCount);
    const largest = schedule.reduce((a, b) => (b.gt(a) ? b : a), new Decimal(0));
    const { cap, over } = installmentOverCap(largest, wages.loanCap, settings.loanRecoveryCapPercent);
    if (over && type.capPolicy === "block") field("principal", "errors.loans.overCap", { cap: cap.toFixed(2) });
    if (over && !consent) field("consentFileId", "errors.loans.consentRequired", { cap: cap.toFixed(2) });
    if (consent) await activateFile(tx, ctx, consent.id);

    const loan = await tx.loan.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId,
        companyId: position.companyId,
        loanTypeId: type.id,
        principal: principal.toFixed(2),
        installmentCount: input.installmentCount,
        firstPeriod: input.firstPeriod,
        overCap: over,
        consentFileId: consent?.id ?? null,
        reason: input.reason ?? null,
        requestedBy: ctx.userId,
      },
      select: { id: true },
    });
    await ensureDefaultDefinition(tx, ctx, {
      subjectType: LOAN_SUBJECT,
      nameAr: "طلب سلفة أو قرض",
      nameEn: "Loan or advance request",
      steps: await loanSteps(tx, ctx.tenantId),
    });
    const started = await startWorkflow(tx, ctx, {
      subjectType: LOAN_SUBJECT,
      subjectId: loan.id,
      attrs: {
        companyId: position.companyId,
        branchId: position.branchId,
        kind: type.kind,
        principal: principal.toNumber(),
        overCap: over,
      },
      employeeId,
      companyId: position.companyId,
    });
    await tx.loan.update({ where: { id: loan.id }, data: { workflowInstanceId: started.instanceId } });
    await audit(tx, ctx, {
      action: "loan.request",
      entityType: "loan",
      entityId: loan.id,
      changes: {
        employeeId,
        loanTypeId: type.id,
        principal: principal.toFixed(2),
        installmentCount: input.installmentCount,
        firstPeriod: input.firstPeriod,
        overCap: over,
        onBehalf: actor.onBehalf,
      },
    });
    if (started.status === "approved") await decideLoan(tx, ctx, loan.id, "approved");
    return { loanId: loan.id, status: started.status, overCap: over };
  });
}

async function decideLoan(tx: Tx, ctx: TenantContext, loanId: string, status: "approved" | "rejected" | "cancelled") {
  await tx.loan.updateMany({
    where: { tenantId: ctx.tenantId, id: loanId, status: "requested" },
    data: { status, decidedAt: ctx.now(), version: { increment: 1 } },
  });
}

export async function withdrawLoan(db: DbClient, ctx: TenantContext, loanId: string): Promise<void> {
  const loan = await inTenant(db, ctx, (tx) => tx.loan.findFirst({ where: { tenantId: ctx.tenantId, id: loanId } }));
  if (!loan || loan.requestedBy !== ctx.userId) throw new DomainError("NOT_FOUND");
  if (loan.status !== "requested" || !loan.workflowInstanceId)
    throw new DomainError("BUSINESS_RULE", "errors.payroll.notPending");
  await cancelInstance(db, ctx, { instanceId: loan.workflowInstanceId });
}

// --- Disbursement and schedule ----------------------------------------------------------------------

/** The first period from `from` whose regular payroll is still open. */
async function firstOpenPeriod(tx: Tx, ctx: TenantContext, companyId: string, from: string): Promise<string> {
  let period = from;
  for (let i = 0; i < 24; i++) {
    try {
      await assertPeriodOpen(tx, ctx, companyId, period);
      return period;
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      period = addPeriodMonths(period, 1);
    }
  }
  throw new DomainError("BUSINESS_RULE", "errors.payroll.periodClosed");
}

/** Disbursement is recorded; the repayment schedule starts (CALCULATIONS §9, LN-01). */
export async function disburseLoan(
  db: DbClient,
  ctx: TenantContext,
  input: { loanId: string; reference?: string | null },
): Promise<{ firstPeriod: string }> {
  return inTenant(db, ctx, async (tx) => {
    const loan = await managedLoan(tx, ctx, input.loanId, true);
    if (loan.status !== "approved") throw new DomainError("BUSINESS_RULE", "errors.loans.notApproved");
    // Payroll may have closed the requested month meanwhile: deductions start at the next open one.
    const first = await firstOpenPeriod(
      tx,
      ctx,
      loan.companyId,
      loan.firstPeriod < currentPeriod(todayOf(ctx)) ? currentPeriod(todayOf(ctx)) : loan.firstPeriod,
    );
    const version = await tx.loanScheduleVersion.create({
      data: { tenantId: ctx.tenantId, loanId: loan.id, version: 1, reason: "disbursement", createdBy: ctx.userId },
      select: { id: true },
    });
    const amounts = installmentSchedule(loan.principal.toString(), loan.installmentCount);
    await tx.loanInstallment.createMany({
      data: amounts.map((amount, i) => ({
        tenantId: ctx.tenantId,
        loanId: loan.id,
        scheduleVersionId: version.id,
        seq: i + 1,
        period: addPeriodMonths(first, i),
        amount: amount.toFixed(2),
      })),
    });
    await tx.loan.update({
      where: { id: loan.id },
      data: {
        status: "active",
        disbursedAt: ctx.now(),
        disbursedBy: ctx.userId,
        disbursementReference: input.reference ?? null,
        version: { increment: 1 },
      },
    });
    await markRunsStale(tx, ctx, loan.companyId);
    await audit(tx, ctx, {
      action: "loan.disburse",
      entityType: "loan",
      entityId: loan.id,
      changes: { status: ["approved", "active"], firstPeriod: first, reference: input.reference ?? null },
    });
    return { firstPeriod: first };
  });
}

/**
 * Asks to defer the next unpaid installment, or to settle the balance early (MODULES K). The
 * Finance Approver decides; the change then creates a new schedule version.
 */
export async function requestLoanChange(
  db: DbClient,
  ctx: TenantContext,
  input: LoanChangeInput,
): Promise<{ changeId: string; status: "pending" | "approved" }> {
  return inTenant(db, ctx, async (tx) => {
    const loan = await managedLoan(tx, ctx, input.loanId, true);
    if (loan.status !== "active") throw new DomainError("BUSINESS_RULE", "errors.loans.notActive");
    const due = await tx.loanInstallment.count({
      where: { tenantId: ctx.tenantId, loanId: loan.id, status: "due", scheduleVersion: { active: true } },
    });
    if (due === 0) throw new DomainError("BUSINESS_RULE", "errors.loans.nothingDue");
    let change: { id: string };
    try {
      change = await tx.loanScheduleChange.create({
        data: {
          tenantId: ctx.tenantId,
          loanId: loan.id,
          kind: input.kind,
          reason: input.reason,
          reference: input.reference ?? null,
          requestedBy: ctx.userId,
        },
        select: { id: true },
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002")
        throw new DomainError("BUSINESS_RULE", "errors.loans.changePending");
      throw error;
    }
    await ensureDefaultDefinition(tx, ctx, {
      subjectType: LOAN_CHANGE_SUBJECT,
      nameAr: "تعديل جدول سداد",
      nameEn: "Repayment schedule change",
      steps: await financeSteps(tx, ctx.tenantId),
    });
    const started = await startWorkflow(tx, ctx, {
      subjectType: LOAN_CHANGE_SUBJECT,
      subjectId: change.id,
      attrs: { companyId: loan.companyId, kind: input.kind },
      employeeId: loan.employeeId,
      companyId: loan.companyId,
    });
    await tx.loanScheduleChange.update({ where: { id: change.id }, data: { workflowInstanceId: started.instanceId } });
    await audit(tx, ctx, {
      action: "loan.change_request",
      entityType: "loan",
      entityId: loan.id,
      changes: { changeId: change.id, kind: input.kind, reason: input.reason },
    });
    if (started.status === "approved") await applyChange(tx, ctx, change.id);
    return { changeId: change.id, status: started.status };
  });
}

/** Applies an approved change: a new schedule version with the unpaid installments. */
async function applyChange(tx: Tx, ctx: TenantContext, changeId: string): Promise<void> {
  const change = await tx.loanScheduleChange.findFirst({ where: { tenantId: ctx.tenantId, id: changeId } });
  if (!change || change.status !== "pending") return;
  await tx.$queryRaw`SELECT id FROM loan WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${change.loanId}::uuid FOR UPDATE`;
  const loan = await tx.loan.findFirstOrThrow({ where: { tenantId: ctx.tenantId, id: change.loanId } });
  if (loan.status !== "active") throw new DomainError("BUSINESS_RULE", "errors.loans.notActive");
  const current = await tx.loanScheduleVersion.findFirstOrThrow({
    where: { tenantId: ctx.tenantId, loanId: loan.id, active: true },
    include: { installments: { orderBy: { seq: "asc" } } },
  });
  const due = current.installments.filter((i) => i.status === "due");
  if (due.length === 0) throw new DomainError("BUSINESS_RULE", "errors.loans.nothingDue");

  if (change.kind === "settle") {
    // Early settlement: the balance is repaid outside payroll and the loan is closed.
    const balance = due.reduce((t, i) => t.plus(i.amount.toString()), new Decimal(0));
    await tx.loanInstallment.updateMany({
      where: { tenantId: ctx.tenantId, id: { in: due.map((i) => i.id) }, status: "due" },
      data: { status: "settled" },
    });
    await tx.loanRepayment.create({
      data: {
        tenantId: ctx.tenantId,
        loanId: loan.id,
        amount: balance.toFixed(2),
        paidOn: day(todayOf(ctx)),
        reference: change.reference,
        createdBy: ctx.userId,
      },
    });
    await tx.loan.update({
      where: { id: loan.id },
      data: { status: "settled", settledAt: ctx.now(), version: { increment: 1 } },
    });
  } else {
    // AC2: the next unpaid installment and every later one move one period on.
    const moved = deferInstallments(
      due.map((i) => ({ seq: i.seq, period: i.period, amount: i.amount })),
      due[0]!.seq,
    );
    const first = await firstOpenPeriod(tx, ctx, loan.companyId, moved[0]!.period);
    const shift = monthsBetween(moved[0]!.period, first);
    await tx.loanScheduleVersion.update({ where: { id: current.id }, data: { active: false } });
    const next = await tx.loanScheduleVersion.create({
      data: {
        tenantId: ctx.tenantId,
        loanId: loan.id,
        version: current.version + 1,
        reason: change.reason,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    await tx.loanInstallment.createMany({
      data: moved.map((m) => ({
        tenantId: ctx.tenantId,
        loanId: loan.id,
        scheduleVersionId: next.id,
        seq: m.seq,
        period: addPeriodMonths(m.period, shift),
        amount: m.amount,
      })),
    });
  }
  await tx.loanScheduleChange.update({
    where: { id: change.id },
    data: { status: "approved", decidedAt: ctx.now() },
  });
  await markRunsStale(tx, ctx, loan.companyId);
  await audit(tx, ctx, {
    action: change.kind === "settle" ? "loan.settle" : "loan.defer",
    entityType: "loan",
    entityId: loan.id,
    changes: { changeId: change.id, fromVersion: current.version },
  });
}

function monthsBetween(from: string, to: string): number {
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
}

// --- Reading ----------------------------------------------------------------------------------------

export type LoanListItem = {
  id: string;
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  typeNameAr: string;
  typeNameEn: string;
  kind: "loan" | "advance";
  principal: string;
  outstanding: string;
  installmentCount: number;
  status: string;
  overCap: boolean;
  createdAt: Date;
};

async function outstandingOf(tx: Tx, tenantId: string, loanIds: string[]) {
  if (loanIds.length === 0) return new Map<string, string>();
  const rows = await tx.loanInstallment.groupBy({
    by: ["loanId"],
    where: { tenantId, loanId: { in: loanIds }, status: "due", scheduleVersion: { active: true } },
    _sum: { amount: true },
  });
  return new Map(rows.map((r) => [r.loanId, money(r._sum.amount)]));
}

async function toItems(
  tx: Tx,
  tenantId: string,
  loans: Prisma.LoanGetPayload<{ include: { loanType: true; employee: true } }>[],
) {
  const outstanding = await outstandingOf(
    tx,
    tenantId,
    loans.map((l) => l.id),
  );
  return loans.map((l) => ({
    id: l.id,
    employeeId: l.employeeId,
    employeeNumber: l.employee.employeeNumber,
    nameAr: `${l.employee.firstNameAr} ${l.employee.familyNameAr}`,
    nameEn: `${l.employee.firstNameEn} ${l.employee.familyNameEn}`,
    typeNameAr: l.loanType.nameAr,
    typeNameEn: l.loanType.nameEn,
    kind: l.loanType.kind,
    principal: money(l.principal),
    outstanding: outstanding.get(l.id) ?? (l.status === "active" ? money(l.principal) : "0.00"),
    installmentCount: l.installmentCount,
    status: l.status,
    overCap: l.overCap,
    createdAt: l.createdAt,
  }));
}

/** Loans of the employees in reach of `loan.view` (or `loan.manage`). */
export async function listLoans(
  db: DbClient,
  ctx: TenantContext,
  query: { status?: string | null; page: number },
): Promise<{ rows: LoanListItem[]; total: number }> {
  const code: PermissionCode = allows(ctx, "loan.view") ? "loan.view" : "loan.manage";
  requirePermission(ctx, code);
  return inTenant(db, ctx, async (tx) => {
    const filter = await listFilter(tx, ctx, [code]);
    if (!filter) return { rows: [], total: 0 };
    const ids = await tx.$queryRaw<{ id: string }[]>`
      WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))})
      SELECT l.id::text AS id
        FROM loan l
        JOIN employee e ON e.tenant_id = l.tenant_id AND e.id = l.employee_id
        JOIN p ON p.employee_id = e.id
       WHERE l.tenant_id = ${ctx.tenantId}::uuid AND ${filter.sql}
       ${query.status ? Prisma.sql`AND l.status = ${query.status}::loan_status` : Prisma.empty}`;
    const where = { tenantId: ctx.tenantId, id: { in: ids.map((r) => r.id) } };
    const [loans, total] = await Promise.all([
      tx.loan.findMany({
        where,
        include: { loanType: true, employee: true },
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * LOANS_PAGE,
        take: LOANS_PAGE,
      }),
      tx.loan.count({ where }),
    ]);
    return { rows: await toItems(tx, ctx.tenantId, loans), total };
  });
}

export async function listEmployeeLoans(db: DbClient, ctx: TenantContext, employeeId: string): Promise<LoanListItem[]> {
  return inTenant(db, ctx, async (tx) => {
    const own = ctx.employeeId === employeeId && allows(ctx, "self.loan.view");
    if (!own) {
      if (!allows(ctx, "loan.manage")) requirePermission(ctx, "loan.view");
      await findEmployee(tx, ctx.tenantId, employeeId);
      const { target } = await employeeTarget(tx, ctx, employeeId);
      if (!may(ctx, "loan.view", target) && !may(ctx, "loan.manage", target)) throw new DomainError("NOT_FOUND");
    }
    const loans = await tx.loan.findMany({
      where: { tenantId: ctx.tenantId, employeeId },
      include: { loanType: true, employee: true },
      orderBy: { createdAt: "desc" },
    });
    return toItems(tx, ctx.tenantId, loans);
  });
}

export type LoanDetail = LoanListItem & {
  firstPeriod: string;
  reason: string | null;
  hasConsent: boolean;
  workflowInstanceId: string | null;
  disbursedAt: Date | null;
  disbursementReference: string | null;
  settledAt: Date | null;
  paid: string;
  installments: { seq: number; period: string; amount: string; status: string; version: number }[];
  repayments: { amount: string; paidOn: string; reference: string | null }[];
  changes: {
    id: string;
    kind: string;
    reason: string;
    status: string;
    createdAt: Date;
    workflowInstanceId: string | null;
  }[];
  own: boolean;
  canManage: boolean;
};

export async function getLoan(db: DbClient, ctx: TenantContext, loanId: string): Promise<LoanDetail> {
  return inTenant(db, ctx, async (tx) => {
    const { loan, own, canManage } = await readableLoan(tx, ctx, loanId);
    const full = await tx.loan.findFirstOrThrow({
      where: { tenantId: ctx.tenantId, id: loan.id },
      include: {
        loanType: true,
        employee: true,
        installments: { include: { scheduleVersion: true }, orderBy: [{ period: "asc" }, { seq: "asc" }] },
        repayments: { orderBy: { paidOn: "asc" } },
        changes: { orderBy: { createdAt: "desc" } },
      },
    });
    const [item] = await toItems(tx, ctx.tenantId, [full]);
    // The current schedule, plus what was deducted under earlier ones.
    const shown = full.installments.filter((i) => i.scheduleVersion.active || i.status !== "due");
    const paid = full.installments
      .filter((i) => i.status === "deducted" || i.status === "settled")
      .reduce((t, i) => t.plus(i.amount.toString()), new Decimal(0));
    return {
      ...item!,
      firstPeriod: full.firstPeriod,
      reason: full.reason,
      hasConsent: full.consentFileId !== null,
      workflowInstanceId: full.workflowInstanceId,
      disbursedAt: full.disbursedAt,
      disbursementReference: canManage ? full.disbursementReference : null,
      settledAt: full.settledAt,
      paid: paid.toFixed(2),
      installments: shown.map((i) => ({
        seq: i.seq,
        period: i.period,
        amount: money(i.amount),
        status: i.status,
        version: i.scheduleVersion.version,
      })),
      repayments: full.repayments.map((r) => ({
        amount: money(r.amount),
        paidOn: iso(r.paidOn),
        reference: r.reference,
      })),
      changes: full.changes.map((c) => ({
        id: c.id,
        kind: c.kind,
        reason: c.reason,
        status: c.status,
        createdAt: c.createdAt,
        workflowInstanceId: c.workflowInstanceId,
      })),
      own,
      canManage,
    };
  });
}

/** The employee's signed consent to an over-cap installment, for those who may read the loan. */
export async function loanConsentUrl(db: DbClient, ctx: TenantContext, loanId: string): Promise<string> {
  const file = await inTenant(db, ctx, async (tx) => {
    const { loan } = await readableLoan(tx, ctx, loanId);
    if (!loan.consentFileId) throw new DomainError("NOT_FOUND");
    const f = await tx.fileObject.findFirst({
      where: { tenantId: ctx.tenantId, id: loan.consentFileId, state: "active" },
    });
    if (!f) throw new DomainError("NOT_FOUND");
    return f;
  });
  return signedLink(ctx.tenantId, file, "inline");
}

/** Companies whose loan types the member manages (the types page's picker). */
export async function loanTypeCompanies(db: DbClient, ctx: TenantContext) {
  requirePermission(ctx, "loan.type.manage");
  return inTenant(db, ctx, async (tx) => {
    const ids = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, ["loan.type.manage"]));
    return tx.company.findMany({
      where: { tenantId: ctx.tenantId, active: true, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, nameAr: true, nameEn: true },
      orderBy: { nameEn: "asc" },
    });
  });
}

// --- Workflow subjects ----------------------------------------------------------------------------

async function describeLoan(tx: Tx, ctx: TenantContext, loanId: string): Promise<SubjectDetail[]> {
  const l = await tx.loan.findFirst({ where: { tenantId: ctx.tenantId, id: loanId }, include: { loanType: true } });
  if (!l) return [];
  const schedule = installmentSchedule(l.principal.toString(), l.installmentCount);
  return [
    { label: "loans.fields.type", value: `${l.loanType.nameAr} · ${l.loanType.nameEn}`, kind: "text" },
    { label: "loans.fields.principal", value: money(l.principal), kind: "text" },
    { label: "loans.fields.installments", value: `${l.installmentCount} × ${schedule[0]!.toFixed(2)}`, kind: "text" },
    { label: "loans.fields.firstPeriod", value: l.firstPeriod, kind: "text" },
    { label: "loans.fields.overCap", value: l.overCap ? "common.yes" : "common.no", kind: "key" },
    { label: "loans.fields.reason", value: l.reason, kind: "text" },
  ];
}

registerSubject(LOAN_SUBJECT, {
  linkPath: (id) => `/loans/${id}`,
  describe: describeLoan,
  attachment: async (tx, ctx, loanId) => {
    const l = await tx.loan.findFirst({
      where: { tenantId: ctx.tenantId, id: loanId },
      select: { consentFileId: true },
    });
    if (!l?.consentFileId) return null;
    return tx.fileObject.findFirst({
      where: { tenantId: ctx.tenantId, id: l.consentFileId, state: "active" },
      select: { storageKey: true, mimeType: true, originalName: true },
    });
  },
  onFinished: async (tx, ctx, finished) => {
    if (finished.status === "changes_requested") return;
    await decideLoan(tx, ctx, finished.subjectId, finished.status);
  },
});

registerSubject(LOAN_CHANGE_SUBJECT, {
  linkPath: () => "/loans",
  describe: async (tx, ctx, changeId) => {
    const c = await tx.loanScheduleChange.findFirst({ where: { tenantId: ctx.tenantId, id: changeId } });
    if (!c) return [];
    return [
      ...(await describeLoan(tx, ctx, c.loanId)).filter((d) => d.label !== "loans.fields.reason"),
      { label: "loans.fields.change", value: `loans.changeKinds.${c.kind}`, kind: "key" },
      { label: "loans.fields.reason", value: c.reason, kind: "text" },
    ];
  },
  onFinished: async (tx, ctx, finished) => {
    if (finished.status === "approved") return applyChange(tx, ctx, finished.subjectId);
    if (finished.status === "changes_requested") return;
    await tx.loanScheduleChange.updateMany({
      where: { tenantId: ctx.tenantId, id: finished.subjectId, status: "pending" },
      data: { status: finished.status, decidedAt: ctx.now() },
    });
  },
});
