import { createHash, timingSafeEqual } from "node:crypto";
import {
  type ChargeRequest,
  type ChargeResult,
  type CheckoutRequest,
  type CheckoutResult,
  type PaymentProvider,
  type RefundRequest,
  type WebhookEvent,
  WebhookSignatureError,
} from "./types";

/**
 * Moyasar (D88), the Saudi card gateway. The card is saved on our own page with Moyasar Form:
 * the payer authorises a 1.00 SAR verification payment with save_card, Moyasar returns a
 * token, and the verification is voided straight away. Card numbers go from the browser to
 * Moyasar only; we keep the token, brand, last four digits and expiry (D34).
 *
 * Moyasar's webhooks carry a shared secret_token in the body, not a signature, so a webhook is
 * only a hint: every payment is fetched again with the secret key before anything is applied.
 */
export const MOYASAR_API = "https://api.moyasar.com/v1";
/** Halalas: the smallest payment Moyasar accepts. */
export const MOYASAR_VERIFY_AMOUNT = 100;

type Fetch = typeof fetch;

export interface MoyasarConfig {
  secretKey: string;
  publishableKey: string;
  /** The secret_token configured on the Moyasar webhook. */
  webhookSecret: string;
  appUrl: string;
  fetch?: Fetch;
  now?: () => Date;
  apiUrl?: string;
}

interface MoyasarPayment {
  id: string;
  status: string;
  amount: number;
  currency: string;
  refunded?: number;
  metadata?: Record<string, string> | null;
  source?: { type?: string; token?: string | null; message?: string | null; response_code?: string | null } | null;
}

interface MoyasarToken {
  id: string;
  status: string;
  brand: string;
  last_four: string;
  month: string;
  year: string;
}

export class MoyasarApiError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    message: string,
  ) {
    super(`Moyasar ${status} ${type}: ${message}`);
    this.name = "MoyasarApiError";
  }
}

/** "12.34" → 1234. Amounts reach the provider as exact 2-decimal strings. */
export function toHalalas(amount: string): number {
  if (!/^\d+\.\d{2}$/.test(amount)) throw new Error(`Not a 2-decimal amount: ${amount}`);
  return Number(amount.replace(".", ""));
}

/** Moyasar's given_id must be a UUID; the same key always gives the same ID, so a retry can't charge twice. */
export function givenId(idempotencyKey: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    return idempotencyKey.toLowerCase();
  }
  const h = createHash("sha256").update(`dmhr:${idempotencyKey}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const CHECKOUT_TTL_MS = 3_600_000;

export class MoyasarPaymentProvider implements PaymentProvider {
  readonly code = "moyasar";
  readonly testMode: boolean;
  private readonly fetch: Fetch;
  private readonly api: string;

  constructor(private readonly config: MoyasarConfig) {
    const live = config.secretKey.startsWith("sk_live_");
    if (!live && !config.secretKey.startsWith("sk_test_")) throw new Error("MOYASAR_SECRET_KEY must start with sk_");
    if (!config.publishableKey.startsWith(live ? "pk_live_" : "pk_test_")) {
      throw new Error("MOYASAR_PUBLISHABLE_KEY must be the same mode (test or live) as the secret key");
    }
    if (config.webhookSecret.length < 32) throw new Error("The webhook secret must be at least 32 characters");
    this.testMode = !live;
    this.fetch = config.fetch ?? fetch;
    this.api = config.apiUrl ?? MOYASAR_API;
  }

  get publishableKey(): string {
    return this.config.publishableKey;
  }

  private now(): Date {
    return this.config.now?.() ?? new Date();
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const res = await this.fetch(`${this.api}${path}`, {
      method,
      headers: {
        authorization: `Basic ${Buffer.from(`${this.config.secretKey}:`).toString("base64")}`,
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) {
      throw new MoyasarApiError(res.status, String(json.type ?? "error"), String(json.message ?? res.statusText));
    }
    return json as T;
  }

  /** Our own page hosts Moyasar Form; the checkout session ID is the reference Moyasar echoes in metadata. */
  async createCheckout(request: CheckoutRequest): Promise<CheckoutResult> {
    const url = new URL(`/pay/moyasar/${request.reference}`, this.config.appUrl);
    url.searchParams.set("return", request.returnUrl);
    return {
      providerRef: request.reference,
      redirectUrl: url.toString(),
      expiresAt: new Date(this.now().getTime() + CHECKOUT_TTL_MS),
    };
  }

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    const id = givenId(request.idempotencyKey);
    let payment: MoyasarPayment;
    try {
      payment = await this.request<MoyasarPayment>("POST", "/payments", {
        given_id: id,
        amount: toHalalas(request.amount),
        currency: request.currency,
        description: request.description,
        callback_url: new URL("/select-tenant", this.config.appUrl).toString(),
        metadata: { dmhr_payment: request.idempotencyKey },
        source: { type: "token", token: request.cardRef },
      });
    } catch (error) {
      if (error instanceof MoyasarApiError && error.type === "used_given_id") {
        // A retry of a request Moyasar already took: its result stands.
        payment = await this.request<MoyasarPayment>("GET", `/payments/${id}`);
      } else if (error instanceof MoyasarApiError && error.status >= 400 && error.status < 500) {
        // Refused before any money moved (invalid or inactive token, validation).
        return { providerRef: id, status: "failed", failureReason: error.type.slice(0, 200) };
      } else {
        throw error; // Network or Moyasar outage: the payment stays pending and is retried with the same ID.
      }
    }
    if (payment.status === "paid" || payment.status === "captured") {
      return { providerRef: payment.id, status: "succeeded", failureReason: null };
    }
    const reason =
      payment.status === "initiated"
        ? "3ds_required"
        : (payment.source?.message ?? payment.source?.response_code ?? payment.status);
    return { providerRef: payment.id, status: "failed", failureReason: reason.slice(0, 200) };
  }

  /**
   * Moyasar has no idempotency key for refunds, so the payment is read first: a retry after a
   * refund that went through (but wasn't recorded) finds it already refunded.
   */
  async refund(request: RefundRequest): Promise<ChargeResult> {
    const amount = toHalalas(request.amount);
    const payment = await this.request<MoyasarPayment>("GET", `/payments/${request.chargeRef}`);
    const refunded = payment.refunded ?? 0;
    if (refunded + amount > payment.amount) {
      return refunded >= amount
        ? { providerRef: payment.id, status: "succeeded", failureReason: null }
        : { providerRef: payment.id, status: "failed", failureReason: "exceeds_refundable" };
    }
    try {
      const after = await this.request<MoyasarPayment>("POST", `/payments/${payment.id}/refund`, { amount });
      return after.status === "refunded"
        ? { providerRef: after.id, status: "succeeded", failureReason: null }
        : { providerRef: after.id, status: "failed", failureReason: after.status };
    } catch (error) {
      if (error instanceof MoyasarApiError && error.status >= 400 && error.status < 500) {
        return { providerRef: payment.id, status: "failed", failureReason: error.type.slice(0, 200) };
      }
      throw error;
    }
  }

  async parseWebhook(rawBody: string, _headers: Headers): Promise<WebhookEvent> {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      throw new WebhookSignatureError("Malformed webhook body");
    }
    const given = Buffer.from(typeof body.secret_token === "string" ? body.secret_token : "");
    const expected = Buffer.from(this.config.webhookSecret);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new WebhookSignatureError();
    if (body.live !== !this.testMode) throw new WebhookSignatureError("Webhook mode doesn't match the keys");
    const data = body.data as MoyasarPayment | undefined;
    const eventId = typeof body.id === "string" ? body.id : "";
    if (!data?.id || !eventId) throw new WebhookSignatureError("Malformed webhook event");
    const checkoutRef = data.metadata?.checkout;
    if (body.type !== "payment_paid" || !checkoutRef) {
      // Renewal charges are settled from the API response; failed card attempts leave the
      // checkout open for another try; our own voids come back here too.
      return { id: `moyasar:${eventId}`, type: "ignored", reason: String(body.type) };
    }
    return this.verifyCheckoutPayment(data.id, checkoutRef);
  }

  /**
   * The verification payment for a checkout, read back from Moyasar: it must be ours (amount,
   * currency, metadata), paid and carry an active token. The 1.00 SAR is then voided (or
   * refunded when Moyasar has already settled it). Used by the webhook and by the return page.
   */
  async verifyCheckoutPayment(paymentId: string, checkoutRef: string): Promise<WebhookEvent> {
    if (!/^[0-9a-f-]{36}$/i.test(paymentId)) throw new WebhookSignatureError("Not a payment ID");
    const id = `moyasar:payment:${paymentId}`;
    const payment = await this.request<MoyasarPayment>("GET", `/payments/${paymentId}`);
    if (payment.metadata?.checkout !== checkoutRef) throw new WebhookSignatureError("Payment is for another checkout");
    if (payment.amount !== MOYASAR_VERIFY_AMOUNT || payment.currency !== "SAR") {
      throw new WebhookSignatureError("Not a verification payment");
    }
    if (!["paid", "voided", "refunded"].includes(payment.status)) {
      return { id, type: "ignored", reason: `payment ${payment.status}` };
    }
    const tokenId = payment.source?.token;
    if (!tokenId) return { id, type: "checkout.failed", checkoutRef, reason: "card_not_saved" };
    const token = await this.request<MoyasarToken>("GET", `/tokens/${tokenId}`);
    if (payment.status === "paid") await this.release(payment.id);
    if (token.status !== "active") return { id, type: "checkout.failed", checkoutRef, reason: `token_${token.status}` };
    const year = Number(token.year);
    return {
      id,
      type: "checkout.completed",
      checkoutRef,
      card: {
        ref: token.id,
        brand: token.brand.toLowerCase(),
        last4: token.last_four,
        expMonth: Number(token.month),
        expYear: year < 100 ? 2000 + year : year,
      },
    };
  }

  /** Gives the verification amount back: void while it can be, refund after settlement. */
  private async release(paymentId: string): Promise<void> {
    try {
      await this.request("POST", `/payments/${paymentId}/void`);
    } catch (error) {
      if (!(error instanceof MoyasarApiError) || error.status >= 500) throw error;
      await this.request("POST", `/payments/${paymentId}/refund`, { amount: MOYASAR_VERIFY_AMOUNT });
    }
  }
}
