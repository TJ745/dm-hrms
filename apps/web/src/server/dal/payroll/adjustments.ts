import "server-only";
import { Decimal } from "@dmhr/business-logic";
import type { DbClient, Tx } from "@dmhr/database";
import type { AdjustmentInput } from "@dmhr/validation";
import { audit } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { employeeFor } from "../employees/access";
import { companyTarget } from "../organization/scope";
import {
  type SubjectDetail,
  cancelInstance,
  ensureDefaultDefinition,
  registerSubject,
  startWorkflow,
} from "../workflow";
import { assertPeriodOpen, financeSteps, markRunsStale, periodBounds, periodKey, periodRecord } from "./runs";

/**
 * Payroll adjustments (MODULES J; CALCULATIONS §7.2): a correction paid in a later period, such
 * as a back-dated salary change or a missed allowance. Requested by a
 * `payroll.adjustment.manage` holder and approved by the Finance Approver (the same route as
 * runs); the next regular run of the target period pays it, and its lock marks it applied.
 */

export const PAYROLL_ADJUSTMENT_SUBJECT = "payroll_adjustment";

export type AdjustmentRow = {
  id: string;
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  componentCode: string;
  componentNameAr: string;
  componentNameEn: string;
  kind: "earning" | "deduction";
  amount: string;
  reason: string;
  status: string;
  workflowInstanceId: string | null;
  createdAt: Date;
};

export async function listAdjustments(
  db: DbClient,
  ctx: TenantContext,
  query: { companyId: string; period: string },
): Promise<AdjustmentRow[]> {
  requirePermission(ctx, "payroll.view", companyTarget(query.companyId));
  return inTenant(db, ctx, async (tx) => {
    const b = periodBounds(query.period);
    const rows = await tx.payrollAdjustment.findMany({
      where: { tenantId: ctx.tenantId, companyId: query.companyId, targetPeriod: { year: b.year, month: b.month } },
      orderBy: { createdAt: "desc" },
      take: 1000,
    });
    const [employees, components] = await Promise.all([
      tx.employee.findMany({
        where: { tenantId: ctx.tenantId, id: { in: [...new Set(rows.map((r) => r.employeeId))] } },
        select: {
          id: true,
          employeeNumber: true,
          firstNameAr: true,
          familyNameAr: true,
          firstNameEn: true,
          familyNameEn: true,
        },
      }),
      tx.salaryComponent.findMany({ where: { tenantId: ctx.tenantId, companyId: query.companyId } }),
    ]);
    const emp = new Map(employees.map((e) => [e.id, e]));
    const comp = new Map(components.map((c) => [c.id, c]));
    return rows.map((r) => {
      const e = emp.get(r.employeeId);
      const c = comp.get(r.componentId);
      return {
        id: r.id,
        employeeId: r.employeeId,
        employeeNumber: e?.employeeNumber ?? "",
        nameAr: e ? `${e.firstNameAr} ${e.familyNameAr}` : "",
        nameEn: e ? `${e.firstNameEn} ${e.familyNameEn}` : "",
        componentCode: c?.code ?? "",
        componentNameAr: c?.nameAr ?? "",
        componentNameEn: c?.nameEn ?? "",
        kind: c?.kind ?? "earning",
        amount: new Decimal(r.amount.toString()).toFixed(2),
        reason: r.reason,
        status: r.status,
        workflowInstanceId: r.workflowInstanceId,
        createdAt: r.createdAt,
      };
    });
  });
}

export async function requestAdjustment(
  db: DbClient,
  ctx: TenantContext,
  input: AdjustmentInput,
): Promise<{ id: string; status: "pending" | "approved" }> {
  return inTenant(db, ctx, async (tx) => {
    const { position } = await employeeFor(tx, ctx, input.employeeId, "payroll.adjustment.manage");
    if (!position) throw new DomainError("BUSINESS_RULE", "errors.payroll.notEmployed");
    const companyId = position.companyId;
    await assertPeriodOpen(tx, ctx, companyId, input.period);
    const component = await tx.salaryComponent.findFirst({
      where: { tenantId: ctx.tenantId, companyId, id: input.componentId, active: true },
    });
    if (!component)
      throw new DomainError("VALIDATION", undefined, undefined, { componentId: ["errors.payroll.component"] });
    if (input.originRunId) {
      const origin = await tx.payrollRun.findFirst({
        where: { tenantId: ctx.tenantId, id: input.originRunId, companyId },
      });
      if (!origin) throw new DomainError("NOT_FOUND");
    }
    const period = await periodRecord(tx, ctx, companyId, input.period);
    const adj = await tx.payrollAdjustment.create({
      data: {
        tenantId: ctx.tenantId,
        companyId,
        employeeId: input.employeeId,
        componentId: component.id,
        targetPeriodId: period.id,
        originRunId: input.originRunId ?? null,
        amount: String(input.amount),
        reason: input.reason,
        requestedBy: ctx.userId,
      },
      select: { id: true },
    });
    await ensureDefaultDefinition(tx, ctx, {
      subjectType: PAYROLL_ADJUSTMENT_SUBJECT,
      nameAr: "تسوية رواتب",
      nameEn: "Payroll adjustment",
      steps: await financeSteps(tx, ctx.tenantId),
    });
    const started = await startWorkflow(tx, ctx, {
      subjectType: PAYROLL_ADJUSTMENT_SUBJECT,
      subjectId: adj.id,
      attrs: { companyId, amount: input.amount, kind: component.kind },
      employeeId: input.employeeId,
      companyId,
    });
    await tx.payrollAdjustment.update({ where: { id: adj.id }, data: { workflowInstanceId: started.instanceId } });
    await audit(tx, ctx, {
      action: "payroll_adjustment.request",
      entityType: "payroll_adjustment",
      entityId: adj.id,
      changes: {
        employeeId: input.employeeId,
        componentId: component.id,
        period: input.period,
        amount: input.amount,
        reason: input.reason,
      },
    });
    if (started.status === "approved") await approveAdjustment(tx, ctx, adj.id);
    return { id: adj.id, status: started.status };
  });
}

export async function withdrawAdjustment(db: DbClient, ctx: TenantContext, adjustmentId: string): Promise<void> {
  requirePermission(ctx, "payroll.adjustment.manage");
  const adj = await inTenant(db, ctx, (tx) =>
    tx.payrollAdjustment.findFirst({ where: { tenantId: ctx.tenantId, id: adjustmentId } }),
  );
  if (!adj || adj.requestedBy !== ctx.userId) throw new DomainError("NOT_FOUND");
  if (adj.status !== "pending" || !adj.workflowInstanceId)
    throw new DomainError("BUSINESS_RULE", "errors.payroll.notPending");
  await cancelInstance(db, ctx, { instanceId: adj.workflowInstanceId });
}

async function approveAdjustment(tx: Tx, ctx: TenantContext, adjustmentId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM payroll_adjustment WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${adjustmentId}::uuid FOR UPDATE`;
  const adj = await tx.payrollAdjustment.findFirst({
    where: { tenantId: ctx.tenantId, id: adjustmentId },
    include: { targetPeriod: true },
  });
  if (!adj || adj.status !== "pending") throw new DomainError("CONFLICT");
  // The target period closed meanwhile: the requester asks again for a later period.
  await assertPeriodOpen(tx, ctx, adj.companyId, periodKey(adj.targetPeriod.year, adj.targetPeriod.month));
  await tx.payrollAdjustment.update({
    where: { id: adj.id },
    data: { status: "approved", decidedAt: ctx.now(), version: { increment: 1 } },
  });
  await markRunsStale(tx, ctx, adj.companyId, [adj.targetPeriodId]);
}

registerSubject(PAYROLL_ADJUSTMENT_SUBJECT, {
  linkPath: () => "/payroll/adjustments",
  describe: async (tx, ctx, id): Promise<SubjectDetail[]> => {
    const a = await tx.payrollAdjustment.findFirst({
      where: { tenantId: ctx.tenantId, id },
      include: { targetPeriod: true, component: { select: { nameAr: true, nameEn: true, kind: true } } },
    });
    if (!a) return [];
    return [
      { label: "payroll.fields.component", value: `${a.component.nameAr} · ${a.component.nameEn}`, kind: "text" },
      { label: "payroll.fields.componentKind", value: `payroll.kinds.${a.component.kind}`, kind: "key" },
      { label: "payroll.fields.period", value: periodKey(a.targetPeriod.year, a.targetPeriod.month), kind: "text" },
      { label: "payroll.fields.amount", value: new Decimal(a.amount.toString()).toFixed(2), kind: "text" },
      { label: "payroll.fields.reason", value: a.reason, kind: "text" },
    ];
  },
  onFinished: async (tx, ctx, finished) => {
    if (finished.status === "approved") return approveAdjustment(tx, ctx, finished.subjectId);
    if (finished.status === "changes_requested") return;
    await tx.payrollAdjustment.updateMany({
      where: { tenantId: ctx.tenantId, id: finished.subjectId, status: "pending" },
      data: { status: finished.status, decidedAt: ctx.now(), version: { increment: 1 } },
    });
  },
});
