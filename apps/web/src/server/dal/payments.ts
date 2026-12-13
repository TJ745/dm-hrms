import "server-only";
import { TEST_CARDS, type TestCard, WebhookSignatureError } from "@dmhr/billing";
import { log } from "../log";
import { billingService, moyasarProvider, paymentProvider, testCheckout, testProvider } from "../platform/billing";
import { DomainError } from "../result";

/**
 * The payment provider's webhook (D34). Not a user request: the signature is the
 * authentication, and handling is idempotent by event ID. Returns the HTTP status.
 */
export async function receivePaymentWebhook(provider: string, rawBody: string, headers: Headers): Promise<number> {
  if (provider !== paymentProvider().code) return 404;
  try {
    const { eventId, duplicate } = await billingService().handleWebhook(rawBody, headers);
    log("info", "payment webhook", { provider, eventId, duplicate });
    return 200;
  } catch (error) {
    if (error instanceof WebhookSignatureError) {
      log("warn", "payment webhook refused: bad signature", { provider });
      return 400;
    }
    throw error;
  }
}

export type TestCheckoutView = {
  tenantName: string;
  purpose: "subscribe" | "update_method" | "pay_invoice";
  interval: "monthly" | "annual" | null;
  plan: { nameAr: string; nameEn: string; monthlyPrice: string; annualPrice: string } | null;
  open: boolean;
};

/**
 * The hosted test checkout (D34): only while the test provider is configured, and only for
 * the user who started the checkout. Anyone else sees a 404.
 */
export async function openTestCheckout(ref: string, userId: string, now = new Date()): Promise<TestCheckoutView> {
  if (!testProvider() || !/^tc_[0-9a-f]{24}$/.test(ref)) throw new DomainError("NOT_FOUND");
  const c = await testCheckout(ref);
  if (!c || c.userId !== userId) throw new DomainError("NOT_FOUND");
  return {
    tenantName: c.tenantName,
    purpose: c.purpose,
    interval: c.interval,
    plan: c.plan,
    open: c.status === "open" && c.expiresAt > now,
  };
}

/** "Pays" with a test card: sends the signed event a real gateway would send, through the same webhook path. */
export async function completeTestCheckout(ref: string, card: string, userId: string): Promise<void> {
  const provider = testProvider();
  if (!provider || !Object.hasOwn(TEST_CARDS, card)) throw new DomainError("NOT_FOUND");
  const view = await openTestCheckout(ref, userId);
  if (!view.open) throw new DomainError("BUSINESS_RULE", "errors.billing.checkoutClosed");
  const { body, headers } = provider.signedEvent(ref, card as TestCard);
  await billingService().handleWebhook(body, new Headers(headers));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MoyasarCheckoutView = TestCheckoutView & { publishableKey: string; testMode: boolean };

/**
 * The Moyasar card form (D88): only while Moyasar is configured, and only for the user who
 * started the checkout. Anyone else sees a 404.
 */
export async function openMoyasarCheckout(ref: string, userId: string, now = new Date()): Promise<MoyasarCheckoutView> {
  const provider = moyasarProvider();
  if (!provider || !UUID.test(ref)) throw new DomainError("NOT_FOUND");
  const c = await testCheckout(ref, "moyasar");
  if (!c || c.userId !== userId) throw new DomainError("NOT_FOUND");
  return {
    tenantName: c.tenantName,
    purpose: c.purpose,
    interval: c.interval,
    plan: c.plan,
    open: c.status === "open" && c.expiresAt > now,
    publishableKey: provider.publishableKey,
    testMode: provider.testMode,
  };
}

/**
 * The payer is back from Moyasar Form with a payment ID. The payment is read back from
 * Moyasar with the secret key (the query string proves nothing) and applied like its webhook,
 * under the same event ID, so whichever arrives second is a no-op.
 */
export async function confirmMoyasarReturn(
  ref: string,
  paymentId: string,
  userId: string,
): Promise<"completed" | "failed" | "pending"> {
  const provider = moyasarProvider();
  if (!provider || !UUID.test(ref) || !UUID.test(paymentId)) throw new DomainError("NOT_FOUND");
  const c = await testCheckout(ref, "moyasar");
  if (!c || c.userId !== userId) throw new DomainError("NOT_FOUND");
  let event;
  try {
    event = await provider.verifyCheckoutPayment(paymentId, ref);
  } catch (error) {
    if (error instanceof WebhookSignatureError) {
      log("warn", "moyasar return refused", { reason: error.message });
      return "failed";
    }
    throw error;
  }
  if (event.type === "ignored") return "pending";
  await billingService().applyProviderEvent(event, { source: "return", paymentId });
  return event.type === "checkout.completed" ? "completed" : "failed";
}
