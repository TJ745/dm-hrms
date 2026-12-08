import "server-only";
import { type Actor, ZatcaApiError } from "@dmhr/billing";
import type { DbClient, TenantStatus } from "@dmhr/database";
import type {
  createTenantInput,
  extendTrialInput,
  featureOverrideInput,
  limitOverrideInput,
  maintenanceInput,
  newPlanInput,
  planVersionInput,
  sellerInput,
  staffInput,
  staffUpdateInput,
  supportRequestInput,
  zatcaOnboardInput,
} from "@dmhr/validation";
import type { z } from "zod";
import { serverEnv } from "@/env";
import { billingService, zatcaService } from "../../platform/billing";
import * as q from "../../platform/console";
import { DomainError } from "../../result";
import { billingDomainError } from "../billing";
import { createTenantByPlatform } from "../tenants";
import { type PlatformContext, requirePlatform } from "./context";

/**
 * The platform console's reads and writes (MODULES A). Each checks the caller's platform
 * permission (PERMISSIONS §8) before calling the platform-role queries in server/platform.
 * Lifecycle changes, overrides and support requests write the platform audit log.
 */

const actor = (ctx: PlatformContext): Actor => ({ userId: ctx.userId, ip: ctx.ip, requestId: ctx.requestId });

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    billingDomainError(error);
  }
}

function audit(ctx: PlatformContext, action: string, details: Record<string, unknown>, targetTenantId?: string) {
  return q.writePlatformAudit({
    actorUserId: ctx.userId,
    action,
    targetTenantId: targetTenantId ?? null,
    details,
    ip: ctx.ip,
    requestId: ctx.requestId,
  });
}

// --- Reads -------------------------------------------------------------------------------

export function dashboard(ctx: PlatformContext) {
  requirePlatform(ctx, "platform.tenant.view");
  return q.dashboardStats(ctx.now());
}

export function tenants(ctx: PlatformContext, filter: { q?: string; status?: TenantStatus; page: number }) {
  requirePlatform(ctx, "platform.tenant.view");
  return q.searchTenants(filter);
}

export async function tenant(ctx: PlatformContext, tenantId: string) {
  requirePlatform(ctx, "platform.tenant.view");
  const t = await q.tenantDetail(tenantId);
  if (!t) throw new DomainError("NOT_FOUND");
  return t;
}

export function invoices(ctx: PlatformContext, filter: { zatca?: "pending" | "cleared" | "rejected"; page: number }) {
  requirePlatform(ctx, "platform.billing.view");
  return q.listPlatformInvoices(filter);
}

export function plans(ctx: PlatformContext) {
  requirePlatform(ctx, "platform.plan.manage");
  return q.listPlans();
}

export function settings(ctx: PlatformContext) {
  requirePlatform(ctx, "platform.settings.manage");
  return q.platformSettings();
}

export function staff(ctx: PlatformContext) {
  requirePlatform(ctx, "platform.settings.manage");
  return q.listStaff();
}

export function activity(ctx: PlatformContext, filter: { page: number; tenantId?: string }) {
  requirePlatform(ctx, "platform.audit.view");
  return q.recentActivity(filter);
}

// --- Tenants -----------------------------------------------------------------------------

export async function createTenant(db: DbClient, ctx: PlatformContext, data: z.infer<typeof createTenantInput>) {
  requirePlatform(ctx, "platform.tenant.manage");
  const created = await createTenantByPlatform(db, {
    actorUserId: ctx.userId,
    name: data.name,
    slug: data.slug,
    ownerEmail: data.ownerEmail,
    appUrl: serverEnv().APP_URL,
    meta: { ip: ctx.ip, userAgent: ctx.userAgent, requestId: ctx.requestId },
    now: ctx.now(),
  });
  await audit(
    ctx,
    "tenant.create",
    { slug: data.slug, ownerEmail: data.ownerEmail, reason: data.reason },
    created.tenantId,
  );
  return created;
}

export function suspendTenant(ctx: PlatformContext, data: { tenantId: string; reason: string }) {
  requirePlatform(ctx, "platform.tenant.suspend");
  return guarded(() => billingService().suspend(data.tenantId, data.reason, actor(ctx)));
}

export function reactivateTenant(ctx: PlatformContext, data: { tenantId: string; reason: string }) {
  requirePlatform(ctx, "platform.tenant.suspend");
  return guarded(() => billingService().reactivate(data.tenantId, data.reason, actor(ctx)));
}

export function cancelTenant(ctx: PlatformContext, data: { tenantId: string; reason: string }) {
  requirePlatform(ctx, "platform.tenant.suspend");
  return guarded(() => billingService().cancelNow(data.tenantId, data.reason, actor(ctx)));
}

export function extendTrial(ctx: PlatformContext, data: z.infer<typeof extendTrialInput>) {
  requirePlatform(ctx, "platform.billing.manage");
  return guarded(() => billingService().extendTrial(data.tenantId, data.days, data.reason, actor(ctx)));
}

export function setFeatureOverride(ctx: PlatformContext, data: z.infer<typeof featureOverrideInput>) {
  requirePlatform(ctx, "platform.tenant.manage");
  const enabled = data.state === "plan" ? null : data.state === "on";
  return guarded(() =>
    billingService().setFeatureOverride(data.tenantId, data.featureCode, enabled, data.reason, actor(ctx)),
  );
}

export function setLimitOverride(ctx: PlatformContext, data: z.infer<typeof limitOverrideInput>) {
  requirePlatform(ctx, "platform.tenant.manage");
  const value = data.mode === "plan" ? undefined : data.mode === "unlimited" ? null : data.value;
  return guarded(() =>
    billingService().setLimitOverride(data.tenantId, data.limitCode, value, data.reason, actor(ctx)),
  );
}

export async function requestSupport(ctx: PlatformContext, data: z.infer<typeof supportRequestInput>) {
  requirePlatform(ctx, "platform.support.request");
  const id = await q.requestSupportAccess({
    tenantId: data.tenantId,
    platformUserId: ctx.userId,
    reason: data.reason,
    hours: data.hours,
    appUrl: serverEnv().APP_URL,
  });
  if (!id) throw new DomainError("NOT_FOUND");
  return { grantId: id };
}

/** Where support staff go to use an approved grant: the tenant's own pages. */
export async function supportSessionSlug(ctx: PlatformContext, tenantId: string): Promise<string | null> {
  requirePlatform(ctx, "platform.support.request");
  return q.approvedGrantSlug(ctx.userId, tenantId, ctx.now());
}

// --- ZATCA -------------------------------------------------------------------------------

export function retryZatca(ctx: PlatformContext, invoiceId: string) {
  requirePlatform(ctx, "platform.billing.manage");
  return guarded(() => zatcaService().retry(invoiceId, ctx.userId));
}

export async function onboardZatca(ctx: PlatformContext, data: z.infer<typeof zatcaOnboardInput>) {
  requirePlatform(ctx, "platform.settings.manage");
  try {
    return await guarded(() => zatcaService().onboard({ ...data, actorUserId: ctx.userId }));
  } catch (error) {
    // ZATCA refused the OTP, the CSR or a compliance sample. Its messages go to the log, not the page.
    if (error instanceof ZatcaApiError) {
      throw new DomainError("BUSINESS_RULE", "errors.platform.zatcaOnboardFailed", { status: error.httpStatus });
    }
    throw error;
  }
}

// --- Plans -------------------------------------------------------------------------------

export async function createPlan(ctx: PlatformContext, data: z.infer<typeof newPlanInput>) {
  requirePlatform(ctx, "platform.plan.manage");
  try {
    const id = await q.createPlan(data, ctx.userId);
    await audit(ctx, "plan.create", { planId: id, code: data.code });
    return { planId: id };
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      throw new DomainError("VALIDATION", "errors.validation.summary", undefined, {
        code: ["errors.platform.planCodeTaken"],
      });
    }
    throw error;
  }
}

export async function createDraftVersion(ctx: PlatformContext, planId: string) {
  requirePlatform(ctx, "platform.plan.manage");
  const id = await q.createDraftVersion(planId, ctx.userId);
  if (!id) throw new DomainError("NOT_FOUND");
  return { planVersionId: id };
}

export async function saveDraftVersion(ctx: PlatformContext, data: z.infer<typeof planVersionInput>) {
  requirePlatform(ctx, "platform.plan.manage");
  const saved = await q.saveDraftVersion(data);
  if (!saved) throw new DomainError("CONFLICT", "errors.platform.versionPublished");
  await audit(ctx, "plan.version_saved", {
    planVersionId: data.planVersionId,
    monthlyPrice: data.monthlyPrice,
    annualPrice: data.annualPrice,
    features: data.features,
    limits: data.limits,
  });
}

export async function publishVersion(ctx: PlatformContext, planVersionId: string) {
  requirePlatform(ctx, "platform.plan.manage");
  const published = await q.publishVersion(planVersionId, ctx.now());
  if (!published) throw new DomainError("CONFLICT", "errors.platform.versionPublished");
  await audit(ctx, "plan.version_published", { planVersionId, planId: published.planId });
}

export async function setPlanStatus(ctx: PlatformContext, planId: string, status: "active" | "archived") {
  requirePlatform(ctx, "platform.plan.manage");
  if (!(await q.setPlanStatus(planId, status)))
    throw new DomainError("BUSINESS_RULE", "errors.platform.trialPlanArchive");
  await audit(ctx, status === "archived" ? "plan.archive" : "plan.restore", { planId });
}

// --- Settings ----------------------------------------------------------------------------

export async function saveSeller(ctx: PlatformContext, data: z.infer<typeof sellerInput>) {
  requirePlatform(ctx, "platform.settings.manage");
  const seller = {
    nameAr: data.nameAr,
    nameEn: data.nameEn,
    vatNumber: data.vatNumber,
    crNumber: data.crNumber,
    address: {
      street: data.street,
      buildingNumber: data.building,
      district: data.district,
      city: data.city,
      postalCode: data.postalCode,
      country: "SA" as const,
    },
  };
  await q.saveSeller(seller, ctx.userId);
  await audit(ctx, "settings.seller", { seller });
}

export async function saveMaintenance(ctx: PlatformContext, data: z.infer<typeof maintenanceInput>) {
  requirePlatform(ctx, "platform.settings.manage");
  await q.saveMaintenance(data, ctx.userId);
  await audit(ctx, "settings.maintenance", data);
}

// --- Staff -------------------------------------------------------------------------------

export async function addStaff(ctx: PlatformContext, data: z.infer<typeof staffInput>) {
  requirePlatform(ctx, "platform.settings.manage");
  const result = await q.addStaff(data.email, data.role, ctx.userId);
  if (result === "no_user") {
    throw new DomainError("VALIDATION", "errors.validation.summary", undefined, {
      email: ["errors.platform.noSuchUser"],
    });
  }
  if (result === "exists") throw new DomainError("BUSINESS_RULE", "errors.platform.alreadyStaff");
  await audit(ctx, "staff.add", { email: data.email, role: data.role });
}

export async function updateStaff(ctx: PlatformContext, data: z.infer<typeof staffUpdateInput>) {
  requirePlatform(ctx, "platform.settings.manage");
  const result = await q.updateStaff(data);
  if (result === "not_found") throw new DomainError("NOT_FOUND");
  if (result === "last_super_admin") throw new DomainError("BUSINESS_RULE", "errors.platform.lastSuperAdmin");
  await audit(ctx, "staff.update", data);
}
