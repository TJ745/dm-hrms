import "server-only";
import {
  BillingService,
  createPaymentProvider,
  MoyasarPaymentProvider,
  parseEncryptionKey,
  type PaymentProvider,
  TestPaymentProvider,
  ZatcaService,
} from "@dmhr/billing";
import { serverEnv } from "@/env";
import { platformDb } from "./db";

// Private storage moved to server/storage.ts (Phase 7); kept here for the billing callers.
export { storage } from "../storage";

const g = globalThis as unknown as {
  dmhrBilling?: BillingService;
  dmhrZatca?: ZatcaService;
  dmhrProvider?: PaymentProvider;
};

/** The configured payment provider (D34). */
export function paymentProvider(): PaymentProvider {
  const env = serverEnv();
  g.dmhrProvider ??= createPaymentProvider({
    provider: env.PAYMENT_PROVIDER,
    webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
    appUrl: env.APP_URL,
    moyasar: { secretKey: env.MOYASAR_SECRET_KEY, publishableKey: env.MOYASAR_PUBLISHABLE_KEY },
  });
  return g.dmhrProvider;
}

/** The test provider, when it is the configured one (its hosted page lives in this app). */
export function testProvider(): TestPaymentProvider | null {
  const p = paymentProvider();
  return p instanceof TestPaymentProvider ? p : null;
}

/** Moyasar, when it is the configured provider (its card form is hosted in this app, D88). */
export function moyasarProvider(): MoyasarPaymentProvider | null {
  const p = paymentProvider();
  return p instanceof MoyasarPaymentProvider ? p : null;
}

/**
 * Billing writes go through @dmhr/billing on the platform role (ARCHITECTURE §6.2): document
 * numbers, webhooks and billing runs span tenants. Callers pass a tenant ID that came from a
 * resolved TenantContext or a platform-admin check, never from the browser.
 */
export function billingService(): BillingService {
  g.dmhrBilling ??= new BillingService({ db: platformDb(), provider: paymentProvider(), appUrl: serverEnv().APP_URL });
  return g.dmhrBilling;
}

export function zatcaService(): ZatcaService {
  g.dmhrZatca ??= new ZatcaService({
    db: platformDb(),
    encryptionKey: parseEncryptionKey(serverEnv().BILLING_ENCRYPTION_KEY),
  });
  return g.dmhrZatca;
}

/**
 * A test-provider checkout by its reference (the hosted test page, D34). Cross-tenant by
 * reference, so on the platform role; the caller checks the signed-in user started it.
 */
export async function testCheckout(providerRef: string, provider: "test" | "moyasar" = "test") {
  const db = platformDb();
  const row = await db.checkoutSession.findUnique({
    where: { provider_providerRef: { provider, providerRef } },
    select: {
      status: true,
      purpose: true,
      interval: true,
      planVersionId: true,
      expiresAt: true,
      tenant: { select: { name: true } },
      createdBy: { select: { userId: true } },
    },
  });
  if (!row) return null;
  // No relation from checkout to plan version (a plain column), so a second read.
  const version = row.planVersionId
    ? await db.planVersion.findUnique({
        where: { id: row.planVersionId },
        select: { monthlyPrice: true, annualPrice: true, plan: { select: { nameAr: true, nameEn: true } } },
      })
    : null;
  return {
    status: row.status,
    purpose: row.purpose,
    interval: row.interval,
    expiresAt: row.expiresAt,
    tenantName: row.tenant.name,
    userId: row.createdBy.userId,
    plan: version
      ? {
          nameAr: version.plan.nameAr,
          nameEn: version.plan.nameEn,
          monthlyPrice: version.monthlyPrice.toFixed(2),
          annualPrice: version.annualPrice.toFixed(2),
        }
      : null,
  };
}
