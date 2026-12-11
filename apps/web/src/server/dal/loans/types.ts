import "server-only";
import type { DbClient, Prisma } from "@dmhr/database";
import type { LoanTypeCreateInput, LoanTypeUpdateInput } from "@dmhr/validation";
import { audit, diff } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import {
  companyTarget,
  findCompany,
  isUniqueViolation,
  reachCompanyIds,
  reachOf,
  requireAny,
} from "../organization/scope";

/**
 * Loan types (MODULES K): the maximum amount (fixed, or a multiple of the fixed gross salary),
 * installments, minimum service, concurrent loans, and what happens to an installment above the
 * cap (D59: refused, or allowed with the employee's documented consent). Deactivated, never
 * deleted.
 */

export type LoanTypeRow = {
  id: string;
  companyId: string;
  code: string;
  kind: "loan" | "advance";
  nameAr: string;
  nameEn: string;
  maxAmount: string | null;
  maxSalaryMultiple: string | null;
  maxInstallments: number;
  minServiceMonths: number;
  maxConcurrent: number;
  capPolicy: "block" | "allow_with_consent";
  active: boolean;
  version: number;
};

const row = (t: Prisma.LoanTypeGetPayload<object>): LoanTypeRow => ({
  id: t.id,
  companyId: t.companyId,
  code: t.code,
  kind: t.kind,
  nameAr: t.nameAr,
  nameEn: t.nameEn,
  maxAmount: t.maxAmount ? t.maxAmount.toFixed(2) : null,
  maxSalaryMultiple: t.maxSalaryMultiple ? t.maxSalaryMultiple.toString() : null,
  maxInstallments: t.maxInstallments,
  minServiceMonths: t.minServiceMonths,
  maxConcurrent: t.maxConcurrent,
  capPolicy: t.capPolicy,
  active: t.active,
  version: t.version,
});

/** Loan types of a company, for loan staff. */
export async function listLoanTypes(db: DbClient, ctx: TenantContext, companyId: string): Promise<LoanTypeRow[]> {
  const codes = ["loan.type.manage", "loan.view", "loan.manage"] as const;
  requireAny(ctx, [...codes]);
  return inTenant(db, ctx, async (tx) => {
    const reach = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, [...codes]));
    if (reach && !reach.includes(companyId)) throw new DomainError("NOT_FOUND");
    const rows = await tx.loanType.findMany({
      where: { tenantId: ctx.tenantId, companyId },
      orderBy: [{ active: "desc" }, { code: "asc" }],
    });
    return rows.map(row);
  });
}

/** Active loan types of the company an employee works for (the request form). */
export async function requestableLoanTypes(
  db: DbClient,
  ctx: TenantContext,
  companyId: string,
): Promise<LoanTypeRow[]> {
  return inTenant(db, ctx, async (tx) => {
    const rows = await tx.loanType.findMany({
      where: { tenantId: ctx.tenantId, companyId, active: true },
      orderBy: { code: "asc" },
    });
    return rows.map(row);
  });
}

const fields = (input: Omit<LoanTypeUpdateInput, "loanTypeId" | "expectedVersion" | "active">) => ({
  nameAr: input.nameAr,
  nameEn: input.nameEn,
  maxAmount: input.maxAmount === null || input.maxAmount === undefined ? null : String(input.maxAmount),
  maxSalaryMultiple:
    input.maxSalaryMultiple === null || input.maxSalaryMultiple === undefined ? null : String(input.maxSalaryMultiple),
  maxInstallments: input.maxInstallments,
  minServiceMonths: input.minServiceMonths,
  maxConcurrent: input.maxConcurrent,
  capPolicy: input.capPolicy,
});

export async function createLoanType(
  db: DbClient,
  ctx: TenantContext,
  input: LoanTypeCreateInput,
): Promise<{ id: string }> {
  requirePermission(ctx, "loan.type.manage", companyTarget(input.companyId));
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    if (!company.active) throw new DomainError("BUSINESS_RULE", "errors.payroll.companyInactive");
    const data = fields(input);
    try {
      const t = await tx.loanType.create({
        data: {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          code: input.code,
          kind: input.kind,
          ...data,
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "loan_type.create",
        entityType: "loan_type",
        entityId: t.id,
        changes: { code: input.code, kind: input.kind, ...data },
      });
      return t;
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
      throw error;
    }
  });
}

export async function updateLoanType(db: DbClient, ctx: TenantContext, input: LoanTypeUpdateInput): Promise<void> {
  requirePermission(ctx, "loan.type.manage");
  await inTenant(db, ctx, async (tx) => {
    await tx.$queryRaw`SELECT id FROM loan_type WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${input.loanTypeId}::uuid FOR UPDATE`;
    const t = await tx.loanType.findFirst({ where: { tenantId: ctx.tenantId, id: input.loanTypeId } });
    if (!t) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, "loan.type.manage", companyTarget(t.companyId));
    if (input.expectedVersion !== undefined && input.expectedVersion !== t.version) throw new DomainError("CONFLICT");
    const data = fields(input);
    const before = row(t);
    const changes = diff(
      {
        ...fields({
          ...before,
          maxAmount: before.maxAmount === null ? null : Number(before.maxAmount),
          maxSalaryMultiple: before.maxSalaryMultiple === null ? null : Number(before.maxSalaryMultiple),
        }),
        active: t.active,
      } as Record<string, unknown>,
      { ...data, active: input.active } as Record<string, unknown>,
    );
    if (Object.keys(changes).length === 0) return;
    await tx.loanType.update({
      where: { id: t.id },
      data: { ...data, active: input.active, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, { action: "loan_type.update", entityType: "loan_type", entityId: t.id, changes });
  });
}
