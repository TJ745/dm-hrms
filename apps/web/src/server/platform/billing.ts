import "server-only";
import {
  BillingService,
  createPaymentProvider,
  parseEncryptionKey,
  type PaymentProvider,
  TestPaymentProvider,
  ZatcaService,
} from "@dmhr/billing";
import { createStorage, type Storage } from "@dmhr/storage";
import { serverEnv } from "@/env";
import { platformDb } from "./db";

const g = globalThis as unknown as {
  dmhrBilling?: BillingService;
  dmhrZatca?: ZatcaService;
  dmhrProvider?: PaymentProvider;
  dmhrStorage?: Storage;
};

/** The configured payment provider (D34). */
export function paymentProvider(): PaymentProvider {
  const env = serverEnv();
  g.dmhrProvider ??= createPaymentProvider({
    provider: env.PAYMENT_PROVIDER,
    webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
    appUrl: env.APP_URL,
  });
  return g.dmhrProvider;
}

/** The test provider, when it is the configured one (its hosted page lives in this app). */
export function testProvider(): TestPaymentProvider | null {
  const p = paymentProvider();
  return p instanceof TestPaymentProvider ? p : null;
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

/** Private storage, for signed download links to invoice PDFs. */
export function storage(): Storage {
  const env = serverEnv();
  g.dmhrStorage ??= createStorage({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  });
  return g.dmhrStorage;
}

/**
 * A test-provider checkout by its reference (the hosted test page, D34). Cross-tenant by
 * reference, so on the platform role; the caller checks the signed-in user started it.
 */
export async function testCheckout(providerRef: string) {
  const db = platformDb();
  const row = await db.checkoutSession.findUnique({
    where: { provider_providerRef: { provider: "test", providerRef } },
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
