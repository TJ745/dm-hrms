import "server-only";
import type { DbClient, Tx } from "@dmhr/database";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { employeeTarget, findEmployee, may } from "../employees/access";
import { signedLink } from "../files";
import { periodKey, runEmployeeLines } from "./runs";

/**
 * Payslips (MODULES J; D60). An employee sees their own published payslips
 * (`self.payslip.view`); `payroll.view` at the employee's position sees all of them. The first
 * time the employee opens one is recorded. PDFs are rendered by the worker after the lock.
 */

export type PayslipListItem = {
  id: string;
  period: string;
  runType: "regular" | "off_cycle" | "reversal";
  runStatus: string;
  net: string;
  published: boolean;
  firstViewedAt: Date | null;
  hasPdf: boolean;
};

async function listFor(
  tx: Tx,
  ctx: TenantContext,
  employeeId: string,
  publishedOnly: boolean,
): Promise<PayslipListItem[]> {
  const slips = await tx.payslip.findMany({
    where: { tenantId: ctx.tenantId, employeeId, ...(publishedOnly ? { publishedAt: { not: null } } : {}) },
    include: { run: { include: { period: true } }, runEmployee: { select: { net: true } } },
    orderBy: { createdAt: "desc" },
    take: 120,
  });
  return slips.map((s) => ({
    id: s.id,
    period: periodKey(s.run.period.year, s.run.period.month),
    runType: s.run.type,
    runStatus: s.run.status,
    net: s.runEmployee.net.toFixed(2),
    published: s.publishedAt !== null,
    firstViewedAt: s.firstViewedAt,
    hasPdf: s.fileId !== null,
  }));
}

export async function listMyPayslips(db: DbClient, ctx: TenantContext): Promise<PayslipListItem[]> {
  requirePermission(ctx, "self.payslip.view");
  if (!ctx.employeeId) throw new DomainError("BUSINESS_RULE", "errors.attendance.noEmployee");
  const employeeId = ctx.employeeId;
  return inTenant(db, ctx, (tx) => listFor(tx, ctx, employeeId, true));
}

export async function listEmployeePayslips(
  db: DbClient,
  ctx: TenantContext,
  employeeId: string,
): Promise<PayslipListItem[]> {
  requirePermission(ctx, "payroll.view");
  return inTenant(db, ctx, async (tx) => {
    await findEmployee(tx, ctx.tenantId, employeeId);
    const { target } = await employeeTarget(tx, ctx, employeeId);
    requirePermission(ctx, "payroll.view", target);
    return listFor(tx, ctx, employeeId, false);
  });
}

/** The payslip, if the member may see it: their own published one, or payroll.view at the employee. */
async function readable(tx: Tx, ctx: TenantContext, payslipId: string) {
  const slip = await tx.payslip.findFirst({
    where: { tenantId: ctx.tenantId, id: payslipId },
    include: { run: { include: { period: true, company: true } }, runEmployee: true, file: true },
  });
  if (!slip) {
    if (!allows(ctx, "self.payslip.view")) requirePermission(ctx, "payroll.view");
    throw new DomainError("NOT_FOUND");
  }
  const own = ctx.employeeId !== null && slip.employeeId === ctx.employeeId && allows(ctx, "self.payslip.view");
  if (own && slip.publishedAt) return { slip, own: true };
  const { target } = await employeeTarget(tx, ctx, slip.employeeId);
  if (may(ctx, "payroll.view", target)) return { slip, own: false };
  if (!allows(ctx, "self.payslip.view")) requirePermission(ctx, "payroll.view");
  throw new DomainError("NOT_FOUND");
}

async function markViewed(tx: Tx, ctx: TenantContext, payslipId: string) {
  await tx.payslip.updateMany({
    where: { tenantId: ctx.tenantId, id: payslipId, firstViewedAt: null },
    data: { firstViewedAt: ctx.now() },
  });
}

export type PayslipView = {
  id: string;
  period: string;
  runType: "regular" | "off_cycle" | "reversal";
  runStatus: string;
  companyNameAr: string;
  companyNameEn: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  gross: string;
  deductions: string;
  net: string;
  employerCost: string | null;
  published: boolean;
  hasPdf: boolean;
  lines: Awaited<ReturnType<typeof runEmployeeLines>>;
};

export async function getPayslip(db: DbClient, ctx: TenantContext, payslipId: string): Promise<PayslipView> {
  return inTenant(db, ctx, async (tx) => {
    const { slip, own } = await readable(tx, ctx, payslipId);
    if (own) await markViewed(tx, ctx, slip.id);
    const re = slip.runEmployee;
    const lines = await runEmployeeLines(tx, ctx.tenantId, re.id);
    return {
      id: slip.id,
      period: periodKey(slip.run.period.year, slip.run.period.month),
      runType: slip.run.type,
      runStatus: slip.run.status,
      companyNameAr: slip.run.company.nameAr,
      companyNameEn: slip.run.company.nameEn,
      employeeNumber: re.employeeNumber,
      nameAr: re.nameAr,
      nameEn: re.nameEn,
      gross: re.gross.toFixed(2),
      deductions: re.totalDeductions.toFixed(2),
      net: re.net.toFixed(2),
      // The employer's contributions are shown to payroll staff only.
      employerCost: own ? null : re.employerCost.toFixed(2),
      published: slip.publishedAt !== null,
      hasPdf: slip.fileId !== null,
      lines: own ? lines.filter((l) => l.lineType !== "employer_cost") : lines,
    };
  });
}

/** A short-lived link to the payslip's PDF, after the same check. */
export async function payslipPdfUrl(db: DbClient, ctx: TenantContext, payslipId: string): Promise<string> {
  const file = await inTenant(db, ctx, async (tx) => {
    const { slip, own } = await readable(tx, ctx, payslipId);
    if (!slip.file || slip.file.state !== "active") throw new DomainError("BUSINESS_RULE", "errors.payroll.pdfPending");
    if (own) await markViewed(tx, ctx, slip.id);
    return slip.file;
  });
  return signedLink(ctx.tenantId, file, "inline");
}
