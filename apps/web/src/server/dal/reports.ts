import "server-only";
import type { DbClient } from "@dmhr/database";
import { type PermissionCode, permissionDef } from "@dmhr/permissions";
import {
  AREAS,
  type Analytics,
  type ExportRequest,
  type Locale,
  MAX_PENDING_EXPORTS,
  type ReportArea,
  type ReportDefinition,
  type ReportParams,
  type ReportResult,
  availableReports,
  paramsSchema,
  reportByCode,
  runReport,
  workforceAnalytics,
} from "@dmhr/reports";
import { audit } from "../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../context";
import { enqueue } from "../outbox";
import { DomainError } from "../result";
import { todayOf } from "./employees/access";
import { signedLink } from "./files";
import { branchWhere, departmentWhere, reachCompanyIds, reachOf } from "./organization/scope";

/**
 * Reports and analytics (MODULES Q, Phase 16). Reports run as the member, under RLS, limited
 * to the reach of the report's permission; money needs report.payroll.view (D78). Exports are
 * built by the worker as the same member (D79). Sensitive reads are audited (PERMISSIONS §3).
 */

/** Rows per page on screen; exports hold up to 50,000 (D79). */
export const REPORT_PAGE_SIZE = 100;

const usableReports = (ctx: TenantContext) => availableReports(ctx.access).filter((r) => allows(ctx, r.permission));

/** The reports the member may run, by area, in catalogue order. */
export function reportCatalogue(ctx: TenantContext): { area: ReportArea; reports: ReportDefinition[] }[] {
  const list = usableReports(ctx);
  return AREAS.map((area) => ({ area, reports: list.filter((r) => r.area === area) })).filter(
    (g) => g.reports.length > 0,
  );
}

/** Exports need report.export; not for support sessions, as a file outlives the session. */
export const mayExport = (ctx: TenantContext) => allows(ctx, "report.export") && !ctx.isSupportGrant;

/** A report the member may run: NOT_FOUND for an unknown code, FORBIDDEN without its permission. */
export function reportFor(ctx: TenantContext, code: string): ReportDefinition {
  const def = reportByCode(code);
  if (!def) throw new DomainError("NOT_FOUND");
  requirePermission(ctx, def.permission);
  if (!usableReports(ctx).includes(def)) throw new DomainError("FEATURE_DISABLED");
  return def;
}

const isSensitive = (code: PermissionCode) => permissionDef(code).sensitive !== undefined;

/** Default dates: the month so far. */
export function defaultParams(ctx: TenantContext): ReportParams {
  const today = todayOf(ctx);
  return { from: `${today.slice(0, 7)}-01`, to: today };
}

/** Runs a report on screen: one page of rows, with the totals of every row. */
export async function viewReport(
  db: DbClient,
  ctx: TenantContext,
  input: { code: string; params: ReportParams; page: number; locale: Locale },
): Promise<ReportResult & { page: number; hasMore: boolean; rowCount: number }> {
  const def = reportFor(ctx, input.code);
  const params = paramsSchema.parse(input.params);
  return inTenant(db, ctx, async (tx) => {
    const result = await runReport(tx, {
      tenantId: ctx.tenantId,
      access: ctx.access,
      locale: input.locale,
      today: todayOf(ctx),
      def,
      params,
    });
    if (isSensitive(def.permission) || result.columns.some((c) => c.money)) {
      await audit(tx, ctx, { action: "report.viewed", entityType: "report", changes: { code: def.code, params } });
    }
    const start = (input.page - 1) * REPORT_PAGE_SIZE;
    return {
      ...result,
      rows: result.rows.slice(start, start + REPORT_PAGE_SIZE),
      page: input.page,
      hasMore: result.rows.length > start + REPORT_PAGE_SIZE,
      rowCount: result.rows.length,
    };
  });
}

/**
 * Asks the worker to build an Excel or PDF file of a report (D79). Needs report.export and
 * the report itself; the worker checks both again when it builds the file.
 */
export async function startReportExport(
  db: DbClient,
  ctx: TenantContext,
  input: ExportRequest & { locale: Locale },
): Promise<{ exportId: string }> {
  requirePermission(ctx, "report.export");
  if (ctx.isSupportGrant) throw new DomainError("FORBIDDEN");
  const def = reportFor(ctx, input.code);
  const { code: _code, format, locale, ...rest } = input;
  const params = paramsSchema.safeParse(rest);
  if (!params.success) throw new DomainError("BUSINESS_RULE", "errors.reports.range");
  return inTenant(db, ctx, async (tx) => {
    const pending = await tx.reportExport.count({
      where: { tenantId: ctx.tenantId, membershipId: ctx.membershipId, status: { in: ["queued", "running"] } },
    });
    if (pending >= MAX_PENDING_EXPORTS) throw new DomainError("BUSINESS_RULE", "errors.reports.tooManyExports");
    const row = await tx.reportExport.create({
      data: {
        tenantId: ctx.tenantId,
        membershipId: ctx.membershipId,
        reportCode: def.code,
        format,
        params: params.data,
        locale,
      },
      select: { id: true },
    });
    await enqueue(tx, ctx.tenantId, {
      type: "report.export_requested",
      payload: { tenantId: ctx.tenantId, exportId: row.id },
    });
    await audit(tx, ctx, {
      action: "report.export_requested",
      entityType: "report_export",
      entityId: row.id,
      changes: { code: def.code, format, params: params.data },
    });
    return { exportId: row.id };
  });
}

export type MyExport = {
  id: string;
  code: string;
  format: "xlsx" | "pdf";
  status: "queued" | "running" | "ready" | "failed" | "expired";
  rowCount: number | null;
  createdAt: Date;
  expiresAt: Date | null;
};

/** The member's recent exports (their own only). */
export async function myExports(db: DbClient, ctx: TenantContext): Promise<MyExport[]> {
  if (!allows(ctx, "report.export")) return [];
  return inTenant(db, ctx, async (tx) => {
    const rows = await tx.reportExport.findMany({
      where: { tenantId: ctx.tenantId, membershipId: ctx.membershipId },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    const now = ctx.now();
    return rows.map((r) => ({
      id: r.id,
      code: r.reportCode,
      format: r.format,
      status: r.status === "ready" && r.expiresAt && r.expiresAt <= now ? "expired" : r.status,
      rowCount: r.rowCount,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
    }));
  });
}

/** A short-lived signed link to the member's own ready export, audited (D79). */
export async function exportLink(db: DbClient, ctx: TenantContext, exportId: string): Promise<string> {
  requirePermission(ctx, "report.export");
  return inTenant(db, ctx, async (tx) => {
    const e = await tx.reportExport.findFirst({
      where: { tenantId: ctx.tenantId, id: exportId, membershipId: ctx.membershipId },
      include: { file: true },
    });
    if (!e || e.status !== "ready" || !e.file || e.file.state !== "active" || !e.expiresAt || e.expiresAt <= ctx.now())
      throw new DomainError("NOT_FOUND");
    await audit(tx, ctx, {
      action: "report.export_downloaded",
      entityType: "report_export",
      entityId: e.id,
      changes: { code: e.reportCode, format: e.format },
    });
    return signedLink(ctx.tenantId, e.file, "attachment");
  });
}

/** The workforce dashboard (D80). */
export async function analytics(db: DbClient, ctx: TenantContext, companyId?: string): Promise<Analytics> {
  requirePermission(ctx, "report.analytics.view");
  return inTenant(db, ctx, async (tx) => {
    const result = await workforceAnalytics(tx, {
      tenantId: ctx.tenantId,
      access: ctx.access,
      today: todayOf(ctx),
      companyId,
    });
    if (result.shows.payroll) {
      await audit(tx, ctx, { action: "report.viewed", entityType: "report", changes: { code: "analytics.workforce" } });
    }
    return result;
  });
}

export type FilterOptions = {
  companies: { id: string; nameAr: string; nameEn: string }[];
  branches: { id: string; companyId: string; nameAr: string; nameEn: string }[];
  departments: { id: string; companyId: string; nameAr: string; nameEn: string }[];
};

/** Companies, branches and departments within the report's reach, for its filters. */
export async function reportFilterOptions(
  db: DbClient,
  ctx: TenantContext,
  def: ReportDefinition,
): Promise<FilterOptions> {
  return inTenant(db, ctx, async (tx) => {
    const reach = await reachOf(tx, ctx, [def.permission]);
    const companyIds = await reachCompanyIds(tx, ctx, reach);
    const select = { id: true, nameAr: true, nameEn: true } as const;
    const [companies, branches, departments] = await Promise.all([
      tx.company.findMany({
        where: { tenantId: ctx.tenantId, ...(companyIds ? { id: { in: companyIds } } : {}) },
        select,
        orderBy: { nameEn: "asc" },
      }),
      tx.branch.findMany({
        where: { tenantId: ctx.tenantId, ...branchWhere(reach) },
        select: { ...select, companyId: true },
        orderBy: { nameEn: "asc" },
      }),
      tx.department.findMany({
        where: { tenantId: ctx.tenantId, ...departmentWhere(reach) },
        select: { ...select, companyId: true },
        orderBy: { nameEn: "asc" },
      }),
    ]);
    return { companies, branches, departments };
  });
}
