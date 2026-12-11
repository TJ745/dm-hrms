import "server-only";
import { SettlementError, calculateSettlement, provisionFor } from "@dmhr/attendance";
import { Decimal } from "@dmhr/business-logic";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import { audit } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { enqueue } from "../../outbox";
import { DomainError } from "../../result";
import { day, employeeFor, employeeTarget, iso, listFilter, may, positionsSql, todayOf } from "../employees/access";
import { signedLink } from "../files";
import { financeSteps, markRunsStale } from "../payroll/runs";
import {
  type SubjectDetail,
  cancelInstance,
  ensureDefaultDefinition,
  registerSubject,
  startWorkflow,
} from "../workflow";

/**
 * Final settlements (MODULES L; CALCULATIONS §11.2; D61–D64). Once an exit is approved, the
 * payroll officer (`settlement.calculate`) calculates the settlement: the unpaid salary of the
 * months no closed run paid (D61), the end-of-service award, leave encashment, notice
 * compensation and the loan balance. Lines can be overridden with a reason
 * (`settlement.override`) and manual lines added. The Finance Approver approves it through the
 * workflow (D62); the officer locks it, which freezes it and renders the bilingual statement,
 * and marks it paid, which recovers the loans. A locked settlement that isn't paid yet can be
 * reversed and calculated again; a paid one is corrected through an off-cycle payroll run.
 */

export const SETTLEMENT_SUBJECT = "final_settlement";
export const SETTLEMENTS_PAGE = 50;
const CALCULATED_KINDS = ["unpaid_salary", "eos", "leave_encashment", "notice_compensation", "loan_recovery"] as const;

type SettlementRecord = Prisma.FinalSettlementGetPayload<object>;
const money = (v: { toString(): string } | null | undefined) => new Decimal(v ? v.toString() : 0).toFixed(2);
const json = (v: unknown) => v as Prisma.InputJsonValue;
const nameOf = (e: { firstNameAr: string; familyNameAr: string; firstNameEn: string; familyNameEn: string }) => ({
  nameAr: `${e.firstNameAr} ${e.familyNameAr}`,
  nameEn: `${e.firstNameEn} ${e.familyNameEn}`,
});

// --- Access ----------------------------------------------------------------------------------------

async function loadSettlement(
  tx: Tx,
  ctx: TenantContext,
  settlementId: string,
  code: "settlement.view" | "settlement.calculate" | "settlement.override",
  lock = false,
): Promise<SettlementRecord> {
  requirePermission(ctx, code);
  if (lock)
    await tx.$queryRaw`SELECT id FROM final_settlement WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${settlementId}::uuid FOR UPDATE`;
  const s = await tx.finalSettlement.findFirst({ where: { tenantId: ctx.tenantId, id: settlementId } });
  if (!s) throw new DomainError("NOT_FOUND");
  const { target } = await employeeTarget(tx, ctx, s.employeeId);
  requirePermission(ctx, code, target);
  return s;
}

function editable(s: SettlementRecord): void {
  if (s.status !== "calculated") throw new DomainError("BUSINESS_RULE", "errors.settlements.notEditable");
}

function mapProblem(error: unknown): never {
  if (error instanceof SettlementError) throw new DomainError("BUSINESS_RULE", `errors.settlements.${error.problem}`);
  throw error;
}

/** Calculated payroll runs of the months a settlement pays must be calculated again (D61). */
async function staleRunsFor(tx: Tx, ctx: TenantContext, companyId: string, from: string | null, to: string | null) {
  if (!from || !to) return;
  const periods = await tx.payrollPeriod.findMany({
    where: { tenantId: ctx.tenantId, companyId, startDate: { gte: day(from), lte: day(to) } },
    select: { id: true },
  });
  if (periods.length)
    await markRunsStale(
      tx,
      ctx,
      companyId,
      periods.map((p) => p.id),
    );
}

const totalOf = (lines: { amount: Prisma.Decimal | Decimal | string }[]) =>
  lines.reduce((t, l) => t.plus(l.amount.toString()), new Decimal(0));

// --- Lists -----------------------------------------------------------------------------------------

export type SettlementListItem = {
  id: string;
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  lastWorkingDay: string;
  exitType: string;
  status: string;
  total: string;
};

export async function listSettlements(
  db: DbClient,
  ctx: TenantContext,
  query: { status?: string | null; page: number },
): Promise<{ rows: SettlementListItem[]; total: number }> {
  requirePermission(ctx, "settlement.view");
  return inTenant(db, ctx, async (tx) => {
    const filter = await listFilter(tx, ctx, ["settlement.view"]);
    if (!filter) return { rows: [], total: 0 };
    const ids = await tx.$queryRaw<{ id: string }[]>`
      WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))})
      SELECT s.id::text AS id
        FROM final_settlement s
        JOIN employee e ON e.tenant_id = s.tenant_id AND e.id = s.employee_id
        JOIN p ON p.employee_id = e.id
       WHERE s.tenant_id = ${ctx.tenantId}::uuid AND ${filter.sql}
       ${query.status ? Prisma.sql`AND s.status = ${query.status}::settlement_status` : Prisma.empty}`;
    const where = { tenantId: ctx.tenantId, id: { in: ids.map((r) => r.id) } };
    const [rows, total] = await Promise.all([
      tx.finalSettlement.findMany({
        where,
        include: { employee: true },
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * SETTLEMENTS_PAGE,
        take: SETTLEMENTS_PAGE,
      }),
      tx.finalSettlement.count({ where }),
    ]);
    return {
      total,
      rows: rows.map((s) => {
        const snap = s.exitSnapshot as { lastWorkingDay: string; exitType: string };
        return {
          id: s.id,
          employeeId: s.employeeId,
          employeeNumber: s.employee.employeeNumber,
          ...nameOf(s.employee),
          lastWorkingDay: snap.lastWorkingDay,
          exitType: snap.exitType,
          status: s.status,
          total: money(s.total),
        };
      }),
    };
  });
}

export type LeaverItem = {
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  lastWorkingDay: string;
  exitType: string;
};

/** Employees whose exit is approved and who have no settlement yet (latest employment period). */
export async function listLeavers(db: DbClient, ctx: TenantContext): Promise<LeaverItem[]> {
  if (!allows(ctx, "settlement.calculate")) return [];
  return inTenant(db, ctx, async (tx) => {
    const filter = await listFilter(tx, ctx, ["settlement.calculate"]);
    if (!filter) return [];
    const rows = await tx.$queryRaw<
      {
        employeeId: string;
        employeeNumber: string;
        firstNameAr: string;
        familyNameAr: string;
        firstNameEn: string;
        familyNameEn: string;
        lastWorkingDay: Date;
        exitType: string;
      }[]
    >`
      WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))}),
      latest AS (
        SELECT DISTINCT ON (ep.employee_id) ep.*
          FROM employment_period ep
         WHERE ep.tenant_id = ${ctx.tenantId}::uuid
         ORDER BY ep.employee_id, ep.hire_date DESC
      )
      SELECT e.id::text AS "employeeId", e.employee_number AS "employeeNumber",
             e.first_name_ar AS "firstNameAr", e.family_name_ar AS "familyNameAr",
             e.first_name_en AS "firstNameEn", e.family_name_en AS "familyNameEn",
             COALESCE(l.last_working_day, l.exit_date) AS "lastWorkingDay", l.exit_type::text AS "exitType"
        FROM latest l
        JOIN employee e ON e.tenant_id = l.tenant_id AND e.id = l.employee_id AND e.deleted_at IS NULL
        JOIN p ON p.employee_id = e.id
       WHERE l.exit_date IS NOT NULL AND ${filter.sql}
         AND NOT EXISTS (
           SELECT 1 FROM final_settlement s
            WHERE s.tenant_id = l.tenant_id AND s.period_id = l.id AND s.status <> 'reversed')
       ORDER BY COALESCE(l.last_working_day, l.exit_date) DESC
       LIMIT 100`;
    return rows.map((r) => ({
      employeeId: r.employeeId,
      employeeNumber: r.employeeNumber,
      ...nameOf(r),
      lastWorkingDay: iso(r.lastWorkingDay),
      exitType: r.exitType,
    }));
  });
}

// --- Calculation -----------------------------------------------------------------------------------

/** Stores a calculation's lines, keeping manual lines and carrying overrides of calculated kinds. */
async function storeLines(
  tx: Tx,
  ctx: TenantContext,
  settlementId: string,
  calc: Awaited<ReturnType<typeof calculateSettlement>>,
) {
  const previous = await tx.settlementLine.findMany({ where: { tenantId: ctx.tenantId, settlementId } });
  const overrides = new Map(
    previous
      .filter((l) => l.overrideReason && l.kind !== "manual_earning" && l.kind !== "manual_deduction")
      .map((l) => [l.kind, l]),
  );
  await tx.settlementLine.deleteMany({
    where: { tenantId: ctx.tenantId, settlementId, kind: { in: [...CALCULATED_KINDS] } },
  });
  await tx.settlementLine.createMany({
    data: calc.lines.map((l, i) => {
      const o = overrides.get(l.kind);
      return {
        tenantId: ctx.tenantId,
        settlementId,
        kind: l.kind,
        position: (i + 1) * 10,
        calculatedAmount: l.amount.toFixed(2),
        amount: o ? o.amount : l.amount.toFixed(2),
        inputs: json(l.inputs),
        overrideReason: o?.overrideReason ?? null,
        overriddenBy: o?.overriddenBy ?? null,
        overriddenAt: o?.overriddenAt ?? null,
        createdBy: ctx.userId,
      };
    }),
  });
  const lines = await tx.settlementLine.findMany({ where: { tenantId: ctx.tenantId, settlementId } });
  return totalOf(lines);
}

const settlementFields = (calc: Awaited<ReturnType<typeof calculateSettlement>>) => ({
  ruleSetVersionId: calc.ruleSetVersionId,
  art87: calc.exit.art87,
  art87Reason: calc.exit.art87Reason,
  serviceYears: calc.service.serviceYears.toFixed(6),
  serviceY: calc.service.years,
  serviceM: calc.service.months,
  serviceD: calc.service.days,
  excludedDays: calc.service.excludedDays,
  eosWage: calc.eosWage.toFixed(2),
  salaryFrom: calc.salaryFrom ? day(calc.salaryFrom) : null,
  salaryTo: calc.salaryTo ? day(calc.salaryTo) : null,
  exitSnapshot: json(calc.exit),
});

export async function createSettlement(
  db: DbClient,
  ctx: TenantContext,
  input: { employeeId: string; art87: boolean; art87Reason: string | null },
): Promise<{ id: string }> {
  return inTenant(db, ctx, async (tx) => {
    await employeeFor(tx, ctx, input.employeeId, "settlement.calculate", true);
    const calc = await calculateSettlement(tx, ctx.tenantId, input).catch(mapProblem);
    const existing = await tx.finalSettlement.count({
      where: { tenantId: ctx.tenantId, periodId: calc.periodId, status: { not: "reversed" } },
    });
    if (existing > 0) throw new DomainError("BUSINESS_RULE", "errors.settlements.exists");
    const s = await tx.finalSettlement.create({
      data: {
        tenantId: ctx.tenantId,
        companyId: calc.companyId,
        employeeId: input.employeeId,
        periodId: calc.periodId,
        ...settlementFields(calc),
        total: "0",
        calculatedAt: ctx.now(),
        calculatedBy: ctx.userId,
      },
      select: { id: true },
    });
    const total = await storeLines(tx, ctx, s.id, calc);
    await tx.finalSettlement.update({ where: { id: s.id }, data: { total: total.toFixed(2) } });
    await staleRunsFor(tx, ctx, calc.companyId, calc.salaryFrom, calc.salaryTo);
    await audit(tx, ctx, {
      action: "settlement.calculate",
      entityType: "final_settlement",
      entityId: s.id,
      changes: { employeeId: input.employeeId, total: total.toFixed(2), art87: calc.exit.art87 },
    });
    return s;
  });
}

/** Calculates again (the exit, salary, leave or loans changed); overrides and manual lines stay. */
export async function recalculateSettlement(
  db: DbClient,
  ctx: TenantContext,
  input: { settlementId: string; art87: boolean; art87Reason: string | null },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const s = await loadSettlement(tx, ctx, input.settlementId, "settlement.calculate", true);
    editable(s);
    const calc = await calculateSettlement(tx, ctx.tenantId, {
      employeeId: s.employeeId,
      settlementId: s.id,
      art87: input.art87,
      art87Reason: input.art87Reason,
    }).catch(mapProblem);
    if (calc.periodId !== s.periodId) throw new DomainError("BUSINESS_RULE", "errors.settlements.notExiting");
    const total = await storeLines(tx, ctx, s.id, calc);
    await tx.finalSettlement.update({
      where: { id: s.id },
      data: {
        ...settlementFields(calc),
        companyId: calc.companyId,
        total: total.toFixed(2),
        calculatedAt: ctx.now(),
        calculatedBy: ctx.userId,
        version: { increment: 1 },
      },
    });
    const from = [iso(s.salaryFrom ?? day("9999-12-31")), calc.salaryFrom ?? "9999-12-31"].sort()[0]!;
    await staleRunsFor(
      tx,
      ctx,
      calc.companyId,
      from === "9999-12-31" ? null : from,
      calc.salaryTo ?? (s.salaryTo ? iso(s.salaryTo) : null),
    );
    await audit(tx, ctx, {
      action: "settlement.recalculate",
      entityType: "final_settlement",
      entityId: s.id,
      changes: { total: [money(s.total), total.toFixed(2)], art87: [s.art87, calc.exit.art87] },
    });
  });
}

/** The amount that counts for a line, with the reason (`settlement.override`, audited). */
export async function overrideLine(
  db: DbClient,
  ctx: TenantContext,
  input: { settlementId: string; lineId: string; amount: number; reason: string },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const s = await loadSettlement(tx, ctx, input.settlementId, "settlement.override", true);
    editable(s);
    const line = await tx.settlementLine.findFirst({
      where: { tenantId: ctx.tenantId, id: input.lineId, settlementId: s.id },
    });
    if (!line) throw new DomainError("NOT_FOUND");
    const amount = new Decimal(input.amount).toFixed(2);
    const back = new Decimal(amount).eq(line.calculatedAmount.toString());
    await tx.settlementLine.update({
      where: { id: line.id },
      data: back
        ? { amount, overrideReason: null, overriddenBy: null, overriddenAt: null }
        : { amount, overrideReason: input.reason, overriddenBy: ctx.userId, overriddenAt: ctx.now() },
    });
    const total = totalOf(await tx.settlementLine.findMany({ where: { tenantId: ctx.tenantId, settlementId: s.id } }));
    await tx.finalSettlement.update({
      where: { id: s.id },
      data: { total: total.toFixed(2), version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: "settlement.override",
      entityType: "final_settlement",
      entityId: s.id,
      changes: { lineId: line.id, kind: line.kind, amount: [money(line.amount), amount], reason: input.reason },
    });
  });
}

export async function addManualLine(
  db: DbClient,
  ctx: TenantContext,
  input: { settlementId: string; kind: "manual_earning" | "manual_deduction"; description: string; amount: number },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const s = await loadSettlement(tx, ctx, input.settlementId, "settlement.calculate", true);
    editable(s);
    const last = await tx.settlementLine.aggregate({
      where: { tenantId: ctx.tenantId, settlementId: s.id },
      _max: { position: true },
    });
    const value = new Decimal(input.amount);
    const amount = (input.kind === "manual_deduction" ? value.negated() : value).toFixed(2);
    await tx.settlementLine.create({
      data: {
        tenantId: ctx.tenantId,
        settlementId: s.id,
        kind: input.kind,
        position: Math.max(100, (last._max.position ?? 0) + 10),
        description: input.description,
        calculatedAmount: amount,
        amount,
        inputs: json({ entered: value.toFixed(2) }),
        createdBy: ctx.userId,
      },
    });
    const total = totalOf(await tx.settlementLine.findMany({ where: { tenantId: ctx.tenantId, settlementId: s.id } }));
    await tx.finalSettlement.update({
      where: { id: s.id },
      data: { total: total.toFixed(2), version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: "settlement.line_add",
      entityType: "final_settlement",
      entityId: s.id,
      changes: { kind: input.kind, description: input.description, amount },
    });
  });
}

export async function removeManualLine(
  db: DbClient,
  ctx: TenantContext,
  input: { settlementId: string; lineId: string },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const s = await loadSettlement(tx, ctx, input.settlementId, "settlement.calculate", true);
    editable(s);
    const line = await tx.settlementLine.findFirst({
      where: { tenantId: ctx.tenantId, id: input.lineId, settlementId: s.id },
    });
    if (!line) throw new DomainError("NOT_FOUND");
    if (line.kind !== "manual_earning" && line.kind !== "manual_deduction")
      throw new DomainError("BUSINESS_RULE", "errors.settlements.notManual");
    await tx.settlementLine.delete({ where: { id: line.id } });
    const total = totalOf(await tx.settlementLine.findMany({ where: { tenantId: ctx.tenantId, settlementId: s.id } }));
    await tx.finalSettlement.update({
      where: { id: s.id },
      data: { total: total.toFixed(2), version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: "settlement.line_remove",
      entityType: "final_settlement",
      entityId: s.id,
      changes: { kind: line.kind, description: line.description, amount: money(line.amount) },
    });
  });
}

// --- Detail ----------------------------------------------------------------------------------------

export type SettlementLineView = {
  id: string;
  kind: string;
  description: string | null;
  calculatedAmount: string;
  amount: string;
  inputs: Record<string, unknown>;
  overrideReason: string | null;
  overridden: boolean;
};

export type SettlementDetail = {
  id: string;
  status: string;
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  companyNameAr: string;
  companyNameEn: string;
  exit: {
    hireDate: string;
    noticeGivenOn: string | null;
    lastWorkingDay: string;
    exitDate: string;
    exitType: string;
    reason: string | null;
    art87: boolean;
    art87Reason: string | null;
  };
  service: { years: number; months: number; days: number; serviceYears: string; excludedDays: number };
  eosWage: string;
  salaryFrom: string | null;
  ruleSet: { nameAr: string; nameEn: string; effectiveFrom: string };
  lines: SettlementLineView[];
  total: string;
  workflowInstanceId: string | null;
  calculatedAt: Date;
  lockedAt: Date | null;
  paidAt: Date | null;
  paidOn: string | null;
  paymentReference: string | null;
  reversedAt: Date | null;
  reversalReason: string | null;
  hasStatement: boolean;
  can: {
    calculate: boolean;
    override: boolean;
    submit: boolean;
    withdraw: boolean;
    lock: boolean;
    pay: boolean;
    reverse: boolean;
  };
};

export async function getSettlement(db: DbClient, ctx: TenantContext, settlementId: string): Promise<SettlementDetail> {
  return inTenant(db, ctx, async (tx) => {
    const s = await loadSettlement(tx, ctx, settlementId, "settlement.view");
    const [employee, company, rules, lines] = await Promise.all([
      tx.employee.findFirstOrThrow({ where: { tenantId: ctx.tenantId, id: s.employeeId } }),
      tx.company.findFirstOrThrow({ where: { tenantId: ctx.tenantId, id: s.companyId } }),
      tx.eosRuleSetVersion.findFirstOrThrow({
        where: { tenantId: ctx.tenantId, id: s.ruleSetVersionId },
        include: { ruleSet: true },
      }),
      tx.settlementLine.findMany({
        where: { tenantId: ctx.tenantId, settlementId: s.id },
        orderBy: { position: "asc" },
      }),
    ]);
    const { target } = await employeeTarget(tx, ctx, s.employeeId);
    const calc = may(ctx, "settlement.calculate", target);
    const snap = s.exitSnapshot as SettlementDetail["exit"];
    return {
      id: s.id,
      status: s.status,
      employeeId: s.employeeId,
      employeeNumber: employee.employeeNumber,
      ...nameOf(employee),
      companyNameAr: company.nameAr,
      companyNameEn: company.nameEn,
      exit: {
        hireDate: snap.hireDate,
        noticeGivenOn: snap.noticeGivenOn,
        lastWorkingDay: snap.lastWorkingDay,
        exitDate: snap.exitDate,
        exitType: snap.exitType,
        reason: snap.reason,
        art87: s.art87,
        art87Reason: s.art87Reason,
      },
      service: {
        years: s.serviceY,
        months: s.serviceM,
        days: s.serviceD,
        serviceYears: new Decimal(s.serviceYears.toString()).toFixed(4),
        excludedDays: s.excludedDays,
      },
      eosWage: money(s.eosWage),
      salaryFrom: s.salaryFrom ? iso(s.salaryFrom) : null,
      ruleSet: {
        nameAr: rules.ruleSet.nameAr,
        nameEn: rules.ruleSet.nameEn,
        effectiveFrom: iso(rules.effectiveFrom),
      },
      lines: lines.map((l) => ({
        id: l.id,
        kind: l.kind,
        description: l.description,
        calculatedAmount: money(l.calculatedAmount),
        amount: money(l.amount),
        inputs: l.inputs as Record<string, unknown>,
        overrideReason: l.overrideReason,
        overridden: l.overrideReason !== null,
      })),
      total: money(s.total),
      workflowInstanceId: s.workflowInstanceId,
      calculatedAt: s.calculatedAt,
      lockedAt: s.lockedAt,
      paidAt: s.paidAt,
      paidOn: s.paidOn ? iso(s.paidOn) : null,
      paymentReference: s.paymentReference,
      reversedAt: s.reversedAt,
      reversalReason: s.reversalReason,
      hasStatement: s.statementFileId !== null,
      can: {
        calculate: calc && s.status === "calculated",
        override: may(ctx, "settlement.override", target) && s.status === "calculated",
        submit: calc && s.status === "calculated",
        withdraw: calc && s.status === "in_review" && s.workflowInstanceId !== null,
        lock: calc && s.status === "approved",
        pay: calc && s.status === "locked",
        reverse: calc && s.status === "locked",
      },
    };
  });
}

// --- Approval (D62) --------------------------------------------------------------------------------

export async function submitSettlement(
  db: DbClient,
  ctx: TenantContext,
  settlementId: string,
): Promise<{ status: "pending" | "approved" }> {
  return inTenant(db, ctx, async (tx) => {
    const s = await loadSettlement(tx, ctx, settlementId, "settlement.calculate", true);
    editable(s);
    await ensureDefaultDefinition(tx, ctx, {
      subjectType: SETTLEMENT_SUBJECT,
      nameAr: "اعتماد المخالصة النهائية",
      nameEn: "Final settlement approval",
      steps: await financeSteps(tx, ctx.tenantId),
    });
    const started = await startWorkflow(tx, ctx, {
      subjectType: SETTLEMENT_SUBJECT,
      subjectId: s.id,
      attrs: { companyId: s.companyId, total: Number(s.total.toString()) },
      companyId: s.companyId,
      employeeId: s.employeeId,
    });
    await tx.finalSettlement.update({
      where: { id: s.id },
      data: {
        status: "in_review",
        submittedAt: ctx.now(),
        workflowInstanceId: started.instanceId,
        version: { increment: 1 },
      },
    });
    await audit(tx, ctx, {
      action: "settlement.submit",
      entityType: "final_settlement",
      entityId: s.id,
      changes: { status: ["calculated", "in_review"], instanceId: started.instanceId },
    });
    if (started.status === "approved") await approveSettlement(tx, ctx, s.id);
    return { status: started.status };
  });
}

export async function withdrawSettlement(db: DbClient, ctx: TenantContext, settlementId: string): Promise<void> {
  const s = await inTenant(db, ctx, (tx) => loadSettlement(tx, ctx, settlementId, "settlement.calculate"));
  if (s.status !== "in_review" || !s.workflowInstanceId)
    throw new DomainError("BUSINESS_RULE", "errors.settlements.notInReview");
  await cancelInstance(db, ctx, { instanceId: s.workflowInstanceId });
}

async function approveSettlement(tx: Tx, ctx: TenantContext, settlementId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM final_settlement WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${settlementId}::uuid FOR UPDATE`;
  const s = await tx.finalSettlement.findFirst({ where: { tenantId: ctx.tenantId, id: settlementId } });
  if (!s || s.status !== "in_review") throw new DomainError("CONFLICT");
  await tx.finalSettlement.update({
    where: { id: s.id },
    data: { status: "approved", approvedAt: ctx.now(), version: { increment: 1 } },
  });
  await audit(tx, ctx, {
    action: "settlement.approve",
    entityType: "final_settlement",
    entityId: s.id,
    changes: { status: ["in_review", "approved"] },
  });
}

registerSubject(SETTLEMENT_SUBJECT, {
  linkPath: (id) => `/settlements/${id}`,
  describe: async (tx, ctx, settlementId): Promise<SubjectDetail[]> => {
    const s = await tx.finalSettlement.findFirst({
      where: { tenantId: ctx.tenantId, id: settlementId },
      include: { employee: true },
    });
    if (!s) return [];
    const snap = s.exitSnapshot as { lastWorkingDay: string; exitType: string };
    const n = nameOf(s.employee);
    return [
      { label: "settlements.fields.employee", value: `${n.nameAr} · ${n.nameEn}`, kind: "text" },
      { label: "settlements.fields.exitType", value: `employees.exitTypes.${snap.exitType}`, kind: "key" },
      { label: "settlements.fields.lastWorkingDay", value: snap.lastWorkingDay, kind: "date" },
      { label: "settlements.fields.total", value: money(s.total), kind: "text" },
    ];
  },
  onFinished: async (tx, ctx, finished) => {
    if (finished.status === "approved") return approveSettlement(tx, ctx, finished.subjectId);
    // Rejected, withdrawn or sent back: the officer reviews, recalculates and submits again.
    await tx.finalSettlement.updateMany({
      where: { tenantId: ctx.tenantId, id: finished.subjectId, status: "in_review" },
      data: { status: "calculated", workflowInstanceId: null, version: { increment: 1 } },
    });
  },
});

// --- Lock, paid, reversal (AC2) --------------------------------------------------------------------

/** Locks an approved settlement: from here its lines never change (AC2); the statement is rendered. */
export async function lockSettlement(db: DbClient, ctx: TenantContext, settlementId: string): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const s = await loadSettlement(tx, ctx, settlementId, "settlement.calculate", true);
    if (s.status !== "approved") throw new DomainError("BUSINESS_RULE", "errors.settlements.notApproved");
    await tx.finalSettlement.update({
      where: { id: s.id },
      data: { status: "locked", lockedAt: ctx.now(), lockedBy: ctx.userId, version: { increment: 1 } },
    });
    await enqueue(tx, ctx.tenantId, {
      type: "settlement.statement",
      payload: { tenantId: ctx.tenantId, settlementId: s.id },
    });
    await audit(tx, ctx, {
      action: "settlement.lock",
      entityType: "final_settlement",
      entityId: s.id,
      changes: { status: ["approved", "locked"], total: money(s.total) },
    });
  });
}

type SalaryInputs = { adjustments?: string[]; months?: { period: string }[] };
type LoanInputs = { loans?: { loanId: string; balance: string; installments: string[] }[] };

/**
 * Marks a locked settlement paid. What it paid is recorded where it came from: the loans it
 * recovered are settled, the payroll adjustments it included are applied and the attendance of
 * the months whose salary it paid is locked like a payroll run's.
 */
export async function markSettlementPaid(
  db: DbClient,
  ctx: TenantContext,
  input: { settlementId: string; paidOn: string; reference: string | null },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const s = await loadSettlement(tx, ctx, input.settlementId, "settlement.calculate", true);
    if (s.status !== "locked") throw new DomainError("BUSINESS_RULE", "errors.settlements.notLocked");
    const lines = await tx.settlementLine.findMany({ where: { tenantId: ctx.tenantId, settlementId: s.id } });
    const salary = lines.find((l) => l.kind === "unpaid_salary")?.inputs as SalaryInputs | undefined;
    const loans = lines.find((l) => l.kind === "loan_recovery");
    // A loan line overridden to nothing recovers nothing; otherwise the balances are recovered.
    const recovered =
      loans && !new Decimal(loans.amount.toString()).isZero() ? ((loans.inputs as LoanInputs).loans ?? []) : [];
    for (const loan of recovered) {
      const settled = await tx.loanInstallment.updateMany({
        where: { tenantId: ctx.tenantId, id: { in: loan.installments }, status: "due" },
        data: { status: "settled" },
      });
      if (settled.count === 0) continue;
      await tx.loanRepayment.create({
        data: {
          tenantId: ctx.tenantId,
          loanId: loan.loanId,
          amount: loan.balance,
          paidOn: day(input.paidOn),
          reference: `settlement:${s.id}`,
          createdBy: ctx.userId,
        },
      });
      await tx.loan.updateMany({
        where: {
          tenantId: ctx.tenantId,
          id: loan.loanId,
          status: "active",
          installments: { none: { status: "due", scheduleVersion: { active: true } } },
        },
        data: { status: "settled", settledAt: ctx.now(), version: { increment: 1 } },
      });
    }
    if (salary?.adjustments?.length)
      await tx.payrollAdjustment.updateMany({
        where: { tenantId: ctx.tenantId, id: { in: salary.adjustments }, status: "approved" },
        data: { status: "applied", version: { increment: 1 } },
      });
    if (s.salaryFrom && s.salaryTo)
      await tx.attendanceDay.updateMany({
        where: {
          tenantId: ctx.tenantId,
          employeeId: s.employeeId,
          workDate: { gte: s.salaryFrom, lte: s.salaryTo },
          payrollLocked: false,
        },
        data: { payrollLocked: true },
      });
    await tx.finalSettlement.update({
      where: { id: s.id },
      data: {
        status: "paid",
        paidAt: ctx.now(),
        paidBy: ctx.userId,
        paidOn: day(input.paidOn),
        paymentReference: input.reference,
        version: { increment: 1 },
      },
    });
    await audit(tx, ctx, {
      action: "settlement.paid",
      entityType: "final_settlement",
      entityId: s.id,
      changes: { status: ["locked", "paid"], paidOn: input.paidOn, reference: input.reference },
    });
  });
}

/** A locked settlement that isn't paid yet is reversed; the employee can then be settled again. */
export async function reverseSettlement(
  db: DbClient,
  ctx: TenantContext,
  input: { settlementId: string; reason: string },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const s = await loadSettlement(tx, ctx, input.settlementId, "settlement.calculate", true);
    if (s.status !== "locked") throw new DomainError("BUSINESS_RULE", "errors.settlements.notReversible");
    await tx.finalSettlement.update({
      where: { id: s.id },
      data: {
        status: "reversed",
        reversedAt: ctx.now(),
        reversedBy: ctx.userId,
        reversalReason: input.reason,
        version: { increment: 1 },
      },
    });
    // The months it paid go back to the regular runs until the employee is settled again.
    await staleRunsFor(
      tx,
      ctx,
      s.companyId,
      s.salaryFrom ? iso(s.salaryFrom) : null,
      s.salaryTo ? iso(s.salaryTo) : null,
    );
    await audit(tx, ctx, {
      action: "settlement.reverse",
      entityType: "final_settlement",
      entityId: s.id,
      changes: { status: ["locked", "reversed"], reason: input.reason },
    });
  });
}

// --- Statement -------------------------------------------------------------------------------------

/** The statement PDF: staff with `settlement.view`, or the employee (`self.payslip.view`). */
export async function statementLink(db: DbClient, ctx: TenantContext, settlementId: string): Promise<string> {
  return inTenant(db, ctx, async (tx) => {
    const s = await tx.finalSettlement.findFirst({
      where: { tenantId: ctx.tenantId, id: settlementId },
      include: { statement: true },
    });
    if (!allows(ctx, "settlement.view") && !allows(ctx, "self.payslip.view")) requirePermission(ctx, "settlement.view");
    if (!s) throw new DomainError("NOT_FOUND");
    const own =
      ctx.employeeId !== null &&
      s.employeeId === ctx.employeeId &&
      allows(ctx, "self.payslip.view") &&
      (s.status === "locked" || s.status === "paid");
    if (!own) {
      const { target } = await employeeTarget(tx, ctx, s.employeeId);
      if (!may(ctx, "settlement.view", target)) throw new DomainError("NOT_FOUND");
    }
    if (!s.statement || s.statement.state !== "active")
      throw new DomainError("BUSINESS_RULE", "errors.settlements.statementPending");
    return signedLink(ctx.tenantId, s.statement, "attachment");
  });
}

export type OwnSettlement = {
  id: string;
  status: string;
  total: string;
  lastWorkingDay: string;
  hasStatement: boolean;
};

/** The member's own locked or paid settlements (self-service). */
export async function mySettlements(db: DbClient, ctx: TenantContext): Promise<OwnSettlement[]> {
  if (!ctx.employeeId || !allows(ctx, "self.payslip.view")) return [];
  const employeeId = ctx.employeeId;
  return inTenant(db, ctx, async (tx) => {
    const rows = await tx.finalSettlement.findMany({
      where: { tenantId: ctx.tenantId, employeeId, status: { in: ["locked", "paid"] } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((s) => ({
      id: s.id,
      status: s.status,
      total: money(s.total),
      lastWorkingDay: (s.exitSnapshot as { lastWorkingDay: string }).lastWorkingDay,
      hasStatement: s.statementFileId !== null,
    }));
  });
}

// --- Provision (MODULES L) -------------------------------------------------------------------------

export type ProvisionPreview = {
  asOf: string;
  hireDate: string;
  service: { years: number; months: number; days: number; serviceYears: string; excludedDays: number };
  wage: string;
  award: string;
  resignation: string;
} | null;

/** "If this employee left today": the award on termination and on resignation. */
export async function provisionPreview(
  db: DbClient,
  ctx: TenantContext,
  employeeId: string,
): Promise<ProvisionPreview> {
  return inTenant(db, ctx, async (tx) => {
    const { position } = await employeeFor(tx, ctx, employeeId, "settlement.view");
    const period = await tx.employmentPeriod.findFirst({
      where: { tenantId: ctx.tenantId, employeeId, exitDate: null },
      orderBy: { hireDate: "desc" },
    });
    const asOf = todayOf(ctx);
    if (!period || !position || iso(period.hireDate) > asOf) return null;
    const [p] = await provisionFor(
      tx,
      ctx.tenantId,
      [{ employeeId, companyId: position.companyId, hireDate: iso(period.hireDate) }],
      asOf,
    );
    if (!p?.service || !p.wage || !p.award || !p.resignation) return null;
    return {
      asOf,
      hireDate: p.hireDate,
      service: {
        years: p.service.years,
        months: p.service.months,
        days: p.service.days,
        serviceYears: p.service.serviceYears.toFixed(4),
        excludedDays: p.service.excludedDays,
      },
      wage: p.wage.toFixed(2),
      award: p.award.toFixed(2),
      resignation: p.resignation.toFixed(2),
    };
  });
}

export type LiabilityRow = {
  companyId: string;
  companyNameAr: string;
  companyNameEn: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  employees: number;
  withoutSalary: number;
  liability: string;
};

/**
 * Accrued end-of-service liability by company and department (MODULES L): the full award of
 * every current employee in reach as of today, by their company's active rules.
 */
export async function liabilityReport(
  db: DbClient,
  ctx: TenantContext,
): Promise<{ asOf: string; rows: LiabilityRow[]; total: string }> {
  requirePermission(ctx, "settlement.view");
  return inTenant(db, ctx, async (tx) => {
    const asOf = todayOf(ctx);
    const filter = await listFilter(tx, ctx, ["settlement.view"]);
    if (!filter) return { asOf, rows: [], total: "0.00" };
    const employees = await tx.$queryRaw<
      { employeeId: string; companyId: string; departmentId: string; hireDate: Date }[]
    >`
      WITH p AS (${positionsSql(ctx.tenantId, asOf)})
      SELECT e.id::text AS "employeeId", p.company_id::text AS "companyId", p.department_id::text AS "departmentId",
             ep.hire_date AS "hireDate"
        FROM employee e
        JOIN p ON p.employee_id = e.id
        JOIN employment_period ep ON ep.tenant_id = e.tenant_id AND ep.employee_id = e.id
         AND ep.exit_date IS NULL AND ep.hire_date <= ${asOf}::date
       WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.deleted_at IS NULL AND e.status <> 'exited' AND ${filter.sql}`;
    const provisions = await provisionFor(
      tx,
      ctx.tenantId,
      employees.map((e) => ({ employeeId: e.employeeId, companyId: e.companyId, hireDate: iso(e.hireDate) })),
      asOf,
    );
    const deptOf = new Map(employees.map((e) => [e.employeeId, e.departmentId]));
    const groups = new Map<
      string,
      { companyId: string; departmentId: string; employees: number; without: number; sum: Decimal }
    >();
    for (const p of provisions) {
      const departmentId = deptOf.get(p.employeeId)!;
      const key = `${p.companyId}:${departmentId}`;
      const g = groups.get(key) ?? {
        companyId: p.companyId,
        departmentId,
        employees: 0,
        without: 0,
        sum: new Decimal(0),
      };
      g.employees += 1;
      if (p.award) g.sum = g.sum.plus(p.award);
      else g.without += 1;
      groups.set(key, g);
    }
    const [companies, departments] = await Promise.all([
      tx.company.findMany({
        where: { tenantId: ctx.tenantId, id: { in: [...new Set([...groups.values()].map((g) => g.companyId))] } },
        select: { id: true, nameAr: true, nameEn: true },
      }),
      tx.department.findMany({
        where: { tenantId: ctx.tenantId, id: { in: [...new Set([...groups.values()].map((g) => g.departmentId))] } },
        select: { id: true, nameAr: true, nameEn: true },
      }),
    ]);
    const company = new Map(companies.map((c) => [c.id, c]));
    const department = new Map(departments.map((d) => [d.id, d]));
    const rows = [...groups.values()]
      .map((g) => ({
        companyId: g.companyId,
        companyNameAr: company.get(g.companyId)?.nameAr ?? "",
        companyNameEn: company.get(g.companyId)?.nameEn ?? "",
        departmentId: g.departmentId,
        departmentNameAr: department.get(g.departmentId)?.nameAr ?? "",
        departmentNameEn: department.get(g.departmentId)?.nameEn ?? "",
        employees: g.employees,
        withoutSalary: g.without,
        liability: g.sum.toFixed(2),
      }))
      .sort(
        (a, b) =>
          a.companyNameEn.localeCompare(b.companyNameEn) || a.departmentNameEn.localeCompare(b.departmentNameEn),
      );
    return { asOf, rows, total: [...groups.values()].reduce((t, g) => t.plus(g.sum), new Decimal(0)).toFixed(2) };
  });
}
