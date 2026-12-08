"use server";

import "server-only";
import {
  createTenantInput,
  extendTrialInput,
  featureOverrideInput,
  invoiceIdInput,
  limitOverrideInput,
  maintenanceInput,
  newPlanInput,
  planIdInput,
  planVersionIdInput,
  planVersionInput,
  sellerInput,
  staffInput,
  staffUpdateInput,
  supportRequestInput,
  tenantReasonInput,
  zatcaOnboardInput,
} from "@dmhr/validation";
import { redirect } from "next/navigation";
import { z } from "zod";
import * as c from "@/server/dal/platform/console";
import { platformAction } from "@/server/dal/platform/context";
import { appDb } from "@/server/db";

// The platform console (MODULES A). platformAction re-checks staff status, two-factor and the
// permission from the session on every call; the DAL checks the permission again.

const f = (fd: FormData, k: string) => fd.get(k);

// --- Tenants -----------------------------------------------------------------------------

export async function createTenantAction(_prev: unknown, fd: FormData) {
  const input = { name: f(fd, "name"), slug: f(fd, "slug"), ownerEmail: f(fd, "ownerEmail"), reason: f(fd, "reason") };
  const r = await platformAction(
    "platform.tenant.manage",
    createTenantInput,
    input,
    (ctx, d) => c.createTenant(appDb(), ctx, d),
    "/tenants",
  );
  if (r.ok) redirect(`/platform/tenants/${r.data.tenantId}`);
  return r;
}

const reasonOf = (fd: FormData) => ({ tenantId: f(fd, "tenantId"), reason: f(fd, "reason") });

export async function suspendTenantAction(_prev: unknown, fd: FormData) {
  return platformAction("platform.tenant.suspend", tenantReasonInput, reasonOf(fd), c.suspendTenant, "/tenants");
}

export async function reactivateTenantAction(_prev: unknown, fd: FormData) {
  return platformAction("platform.tenant.suspend", tenantReasonInput, reasonOf(fd), c.reactivateTenant, "/tenants");
}

export async function cancelTenantAction(_prev: unknown, fd: FormData) {
  return platformAction("platform.tenant.suspend", tenantReasonInput, reasonOf(fd), c.cancelTenant, "/tenants");
}

export async function extendTrialAction(_prev: unknown, fd: FormData) {
  const input = { ...reasonOf(fd), days: f(fd, "days") };
  return platformAction("platform.billing.manage", extendTrialInput, input, c.extendTrial, "/tenants");
}

export async function featureOverrideAction(_prev: unknown, fd: FormData) {
  const input = { ...reasonOf(fd), featureCode: f(fd, "featureCode"), state: f(fd, "state") };
  return platformAction("platform.tenant.manage", featureOverrideInput, input, c.setFeatureOverride, "/tenants");
}

export async function limitOverrideAction(_prev: unknown, fd: FormData) {
  const input = { ...reasonOf(fd), limitCode: f(fd, "limitCode"), mode: f(fd, "mode"), value: f(fd, "value") };
  return platformAction("platform.tenant.manage", limitOverrideInput, input, c.setLimitOverride, "/tenants");
}

export async function requestSupportAction(_prev: unknown, fd: FormData) {
  const input = { ...reasonOf(fd), hours: f(fd, "hours") };
  return platformAction("platform.support.request", supportRequestInput, input, c.requestSupport, "/tenants");
}

/** Opens the tenant's pages under an approved grant. */
export async function openSupportSessionAction(tenantId: string) {
  const r = await platformAction("platform.support.request", z.object({ tenantId: z.uuid() }), { tenantId }, (ctx, d) =>
    c.supportSessionSlug(ctx, d.tenantId),
  );
  if (r.ok && r.data) redirect(`/${r.data}`);
  return r.ok ? { ok: false as const, error: { code: "NOT_FOUND", messageKey: "errors.platform.noActiveGrant" } } : r;
}

// --- Invoices ----------------------------------------------------------------------------

export async function retryZatcaAction(invoiceId: string) {
  return platformAction(
    "platform.billing.manage",
    invoiceIdInput,
    { invoiceId },
    (ctx, d) => c.retryZatca(ctx, d.invoiceId),
    "/invoices",
  );
}

// --- Plans -------------------------------------------------------------------------------

export async function createPlanAction(_prev: unknown, fd: FormData) {
  const input = { code: f(fd, "code"), nameAr: f(fd, "nameAr"), nameEn: f(fd, "nameEn") };
  return platformAction("platform.plan.manage", newPlanInput, input, c.createPlan, "/plans");
}

export async function createDraftAction(planId: string) {
  const r = await platformAction("platform.plan.manage", planIdInput, { planId }, (ctx, d) =>
    c.createDraftVersion(ctx, d.planId),
  );
  if (r.ok) redirect(`/platform/plans/${r.data.planVersionId}`);
  return r;
}

export async function saveDraftAction(_prev: unknown, fd: FormData) {
  const limit = (k: string) => f(fd, `limit:${k}`);
  const input = {
    planVersionId: f(fd, "planVersionId"),
    monthlyPrice: f(fd, "monthlyPrice"),
    annualPrice: f(fd, "annualPrice"),
    features: fd.getAll("features"),
    limits: {
      active_employees: limit("active_employees"),
      companies: limit("companies"),
      branches: limit("branches"),
      admin_users: limit("admin_users"),
      storage_gb: limit("storage_gb"),
    },
  };
  return platformAction("platform.plan.manage", planVersionInput, input, c.saveDraftVersion, "/plans");
}

/** Publishing ends the draft, so the draft page goes away: back to the plan list. */
export async function publishVersionAction(planVersionId: string) {
  const r = await platformAction(
    "platform.plan.manage",
    planVersionIdInput,
    { planVersionId },
    (ctx, d) => c.publishVersion(ctx, d.planVersionId),
    "/plans",
  );
  if (r.ok) redirect("/platform/plans");
  return r;
}

export async function setPlanStatusAction(planId: string, archived: boolean) {
  return platformAction(
    "platform.plan.manage",
    planIdInput,
    { planId },
    (ctx, d) => c.setPlanStatus(ctx, d.planId, archived ? "archived" : "active"),
    "/plans",
  );
}

// --- Settings ----------------------------------------------------------------------------

export async function saveSellerAction(_prev: unknown, fd: FormData) {
  const keys = ["nameAr", "nameEn", "vatNumber", "crNumber", "street", "building", "district", "city", "postalCode"];
  const input = Object.fromEntries(keys.map((k) => [k, f(fd, k)]));
  return platformAction("platform.settings.manage", sellerInput, input, c.saveSeller, "/settings");
}

export async function saveMaintenanceAction(_prev: unknown, fd: FormData) {
  const input = { enabled: f(fd, "enabled"), messageAr: f(fd, "messageAr"), messageEn: f(fd, "messageEn") };
  return platformAction("platform.settings.manage", maintenanceInput, input, c.saveMaintenance, "/");
}

export async function onboardZatcaAction(_prev: unknown, fd: FormData) {
  const input = { environment: f(fd, "environment"), otp: f(fd, "otp") };
  return platformAction("platform.settings.manage", zatcaOnboardInput, input, c.onboardZatca, "/settings");
}

// --- Staff -------------------------------------------------------------------------------

export async function addStaffAction(_prev: unknown, fd: FormData) {
  return platformAction(
    "platform.settings.manage",
    staffInput,
    { email: f(fd, "email"), role: f(fd, "role") },
    c.addStaff,
    "/staff",
  );
}

export async function updateStaffAction(userId: string, role: string, active: boolean) {
  return platformAction(
    "platform.settings.manage",
    staffUpdateInput,
    { userId, role, active },
    c.updateStaff,
    "/staff",
  );
}
