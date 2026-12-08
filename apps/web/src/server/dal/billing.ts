import "server-only";
import { BillingError, measureUsage } from "@dmhr/billing";
import { Decimal, type LimitCode, LIMIT_CODES, limitState, type LimitState } from "@dmhr/business-logic";
import type { DbClient } from "@dmhr/database";
import type { billingProfileInput, planChoiceInput } from "@dmhr/validation";
import type { z } from "zod";
import { audit, diff } from "../audit";
import { type TenantContext, inTenant, requirePermission } from "../context";
import { billingService, paymentProvider, storage } from "../platform/billing";
import { DomainError } from "../result";

export type PlanOption = {
  planVersionId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  monthlyPrice: string;
  annualPrice: string;
  features: string[];
  limits: Partial<Record<LimitCode, number>>;
};

export type BillingOverview = {
  status: string;
  suspensionCause: string | null;
  planCode: string;
  planNameAr: string;
  planNameEn: string;
  planVersionId: string;
  interval: "monthly" | "annual" | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  trialEndsAt: Date | null;
  pastDueSince: Date | null;
  purgeAfter: Date | null;
  card: { brand: string; last4: string; expMonth: number; expYear: number } | null;
  usage: { code: LimitCode; used: number; limit: number | null; state: LimitState }[];
  plans: PlanOption[];
  profile: z.infer<typeof billingProfileInput> | null;
  invoices: {
    id: string;
    kind: "invoice" | "credit_note";
    number: string;
    issuedAt: Date | null;
    total: string;
    status: string;
    zatcaStatus: string;
    hasPdf: boolean;
  }[];
  unpaid: number;
  testMode: boolean;
};

/** Exact decimals for display; money never goes through floating point (ADR-0010). */
const money = (v: { toString(): string }) => new Decimal(v.toString()).toFixed(2);

/** The billing page (MODULES A): account owners and holders of tenant.billing.manage. */
export async function billingOverview(db: DbClient, ctx: TenantContext): Promise<BillingOverview> {
  requirePermission(ctx, "tenant.billing.manage");
  return inTenant(db, ctx, async (tx) => {
    const sub = await tx.subscription.findUniqueOrThrow({
      where: { tenantId: ctx.tenantId },
      include: { planVersion: { include: { plan: true } }, paymentMethod: true },
    });
    const tenant = await tx.tenant.findUniqueOrThrow({
      where: { id: ctx.tenantId },
      select: { trialEndsAt: true, purgeAfter: true },
    });
    const usage = await measureUsage(tx, ctx.tenantId);
    const versions = await tx.planVersion.findMany({
      where: { publishedAt: { not: null }, plan: { status: "active" } },
      include: { plan: true, features: true, limits: true },
      orderBy: [{ plan: { sort: "asc" } }, { version: "desc" }],
    });
    // The newest published version of each active plan.
    const latest = new Map<string, (typeof versions)[number]>();
    for (const v of versions) if (!latest.has(v.planId)) latest.set(v.planId, v);
    const profile = await tx.tenantBillingProfile.findUnique({ where: { tenantId: ctx.tenantId } });
    const invoices = await tx.invoice.findMany({
      where: { tenantId: ctx.tenantId, status: { not: "draft" } },
      orderBy: { issuedAt: "desc" },
      take: 100,
    });
    const limits = ctx.entitlements?.limits;
    return {
      status: sub.status,
      suspensionCause: sub.suspensionCause,
      planCode: sub.planVersion.plan.code,
      planNameAr: sub.planVersion.plan.nameAr,
      planNameEn: sub.planVersion.plan.nameEn,
      planVersionId: sub.planVersionId,
      interval: sub.interval,
      currentPeriodEnd: sub.currentPeriodEnd,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      trialEndsAt: tenant.trialEndsAt,
      pastDueSince: sub.pastDueSince,
      purgeAfter: tenant.purgeAfter,
      card:
        sub.paymentMethod && !sub.paymentMethod.removedAt
          ? {
              brand: sub.paymentMethod.brand,
              last4: sub.paymentMethod.last4,
              expMonth: sub.paymentMethod.expMonth,
              expYear: sub.paymentMethod.expYear,
            }
          : null,
      usage: LIMIT_CODES.map((code) => {
        const limit = limits?.[code] ?? null;
        const used = usage[code];
        return { code, used, limit, state: limitState(used, limit) };
      }),
      plans: [...latest.values()].map((v) => ({
        planVersionId: v.id,
        code: v.plan.code,
        nameAr: v.plan.nameAr,
        nameEn: v.plan.nameEn,
        monthlyPrice: money(v.monthlyPrice),
        annualPrice: money(v.annualPrice),
        features: v.features.map((f) => f.featureCode),
        limits: Object.fromEntries(v.limits.map((l) => [l.limitCode, l.value])),
      })),
      profile: profile
        ? {
            legalName: profile.legalName,
            vatNumber: profile.vatNumber,
            crNumber: profile.crNumber,
            street: profile.street,
            building: profile.building,
            district: profile.district,
            city: profile.city,
            postalCode: profile.postalCode,
            billingEmail: profile.billingEmail,
          }
        : null,
      invoices: invoices.map((i) => ({
        id: i.id,
        kind: i.kind,
        number: i.number,
        issuedAt: i.issuedAt,
        total: money(i.total),
        status: i.status,
        zatcaStatus: i.zatcaStatus,
        hasPdf: i.pdfKey !== null,
      })),
      unpaid: invoices.filter((i) => i.kind === "invoice" && i.status === "issued").length,
      testMode: paymentProvider().testMode,
    };
  });
}

/** The buyer details printed on invoices (PRD §4). */
export async function saveBillingProfile(
  db: DbClient,
  ctx: TenantContext,
  input: z.infer<typeof billingProfileInput>,
): Promise<void> {
  requirePermission(ctx, "tenant.billing.manage");
  await inTenant(db, ctx, async (tx) => {
    const before = await tx.tenantBillingProfile.findUnique({ where: { tenantId: ctx.tenantId } });
    if (before) {
      await tx.tenantBillingProfile.update({
        where: { tenantId: ctx.tenantId },
        data: { ...input, updatedBy: ctx.userId, version: { increment: 1 } },
      });
    } else {
      await tx.tenantBillingProfile.create({ data: { tenantId: ctx.tenantId, ...input, updatedBy: ctx.userId } });
    }
    await audit(tx, ctx, {
      action: before ? "billing_profile.update" : "billing_profile.create",
      entityType: "tenant_billing_profile",
      entityId: before?.id ?? null,
      changes: before ? diff(before as unknown as Record<string, unknown>, input) : input,
    });
  });
}

/** Maps billing refusals to the action result codes (API_AND_SERVER_ACTIONS §2.4). */
export function billingDomainError(error: unknown): never {
  if (error instanceof BillingError) {
    switch (error.code) {
      case "DOWNGRADE_BLOCKED":
        throw new DomainError("LIMIT_REACHED", "errors.billing.downgradeBlocked", {
          items: (error.details?.blockers ?? []).map((b) => `${b.code}:${b.used}/${b.limit}`).join(","),
        });
      case "BILLING_PROFILE_REQUIRED":
        throw new DomainError("BUSINESS_RULE", "errors.billing.profileRequired");
      case "PLAN_NOT_AVAILABLE":
        throw new DomainError("NOT_FOUND", "errors.billing.planNotAvailable");
      case "SELLER_NOT_CONFIGURED":
        throw new DomainError("BUSINESS_RULE", "errors.billing.sellerNotConfigured");
      case "NOT_FOUND":
        throw new DomainError("NOT_FOUND");
      default:
        throw new DomainError("BUSINESS_RULE", "errors.billing.invalidState");
    }
  }
  throw error;
}

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    billingDomainError(error);
  }
}

const returnUrl = (appUrl: string, ctx: TenantContext) => `${appUrl}/${ctx.tenantSlug}/billing`;

async function ownerEmail(db: DbClient, ctx: TenantContext): Promise<string> {
  const u = await db.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { email: true } });
  return u.email;
}

/** Subscribe (trial, or after it ended): a hosted checkout saves the card (D34, D37). */
export async function startSubscribe(
  db: DbClient,
  ctx: TenantContext,
  input: z.infer<typeof planChoiceInput>,
  appUrl: string,
  locale: "ar" | "en",
): Promise<{ redirectUrl: string }> {
  requirePermission(ctx, "tenant.billing.manage");
  const customerEmail = await ownerEmail(db, ctx);
  return guarded(() =>
    billingService().startCheckout({
      tenantId: ctx.tenantId,
      membershipId: ctx.membershipId,
      customerEmail,
      locale,
      returnUrl: returnUrl(appUrl, ctx),
      purpose: "subscribe",
      planVersionId: input.planVersionId,
      interval: input.interval,
    }),
  );
}

/** Replace the card; any open invoice is charged to the new one. */
export async function startCardUpdate(
  db: DbClient,
  ctx: TenantContext,
  appUrl: string,
  locale: "ar" | "en",
): Promise<{ redirectUrl: string }> {
  requirePermission(ctx, "tenant.billing.manage");
  const customerEmail = await ownerEmail(db, ctx);
  return guarded(() =>
    billingService().startCheckout({
      tenantId: ctx.tenantId,
      membershipId: ctx.membershipId,
      customerEmail,
      locale,
      returnUrl: returnUrl(appUrl, ctx),
      purpose: "update_method",
    }),
  );
}

const actorOf = (ctx: TenantContext) => ({ userId: ctx.userId, ip: ctx.ip, requestId: ctx.requestId });

export async function changePlan(ctx: TenantContext, input: z.infer<typeof planChoiceInput>): Promise<void> {
  requirePermission(ctx, "tenant.billing.manage");
  await guarded(() => billingService().changePlan(ctx.tenantId, input.planVersionId, input.interval, actorOf(ctx)));
}

export async function setCancelAtPeriodEnd(ctx: TenantContext, cancel: boolean): Promise<void> {
  requirePermission(ctx, "tenant.billing.manage");
  await guarded(() => billingService().setCancelAtPeriodEnd(ctx.tenantId, cancel, actorOf(ctx)));
}

/** Charge the open invoices to the saved card now. */
export async function payNow(ctx: TenantContext): Promise<"paid" | "failed" | "no_method" | "nothing_due"> {
  requirePermission(ctx, "tenant.billing.manage");
  return guarded(() => billingService().collect(ctx.tenantId));
}

/** A short-lived signed link to an invoice PDF (ADR-0011), after the permission check. */
export async function invoicePdfUrl(db: DbClient, ctx: TenantContext, invoiceId: string): Promise<string> {
  requirePermission(ctx, "tenant.billing.manage");
  const inv = await inTenant(db, ctx, (tx) =>
    tx.invoice.findFirst({ where: { tenantId: ctx.tenantId, id: invoiceId }, select: { number: true, pdfKey: true } }),
  );
  if (!inv?.pdfKey) throw new DomainError("NOT_FOUND");
  return storage().presignDownload(inv.pdfKey, `${inv.number}.pdf`, 60);
}

/** The cleared XML: the legal e-invoice (D35). */
export async function invoiceXml(
  db: DbClient,
  ctx: TenantContext,
  invoiceId: string,
): Promise<{ number: string; xml: string }> {
  requirePermission(ctx, "tenant.billing.manage");
  const inv = await inTenant(db, ctx, (tx) =>
    tx.invoice.findFirst({
      where: { tenantId: ctx.tenantId, id: invoiceId, zatcaStatus: "cleared" },
      select: { number: true, zatcaXml: true },
    }),
  );
  if (!inv?.zatcaXml) throw new DomainError("NOT_FOUND");
  return { number: inv.number, xml: inv.zatcaXml };
}
