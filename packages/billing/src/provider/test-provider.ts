import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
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
 * The test provider (D34): a stand-in gateway for development, tests and demos. Its hosted
 * page lives in the web app (/test-gateway/{ref}) and offers three made-up cards; webhooks
 * are signed with HMAC-SHA256 like a real gateway's. It never moves money.
 */
export const TEST_CARDS = {
  /** Saved; every charge succeeds. */
  success: { number: "4111 1111 1111 1111", brand: "visa", last4: "1111", outcome: "ok" },
  /** Saved; every charge is declined (for dunning). */
  declineLater: { number: "4000 0000 0000 0341", brand: "visa", last4: "0341", outcome: "fail" },
  /** Refused at checkout. */
  refused: { number: "4000 0000 0000 0002", brand: "visa", last4: "0002", outcome: null },
} as const;
export type TestCard = keyof typeof TEST_CARDS;

export const TEST_SIGNATURE_HEADER = "x-dmhr-test-signature";
/** Webhooks older than this are refused, so a captured request can't be replayed later. */
const TOLERANCE_SECONDS = 300;

const event = z.discriminatedUnion("type", [
  z.object({
    id: z.string().min(1),
    type: z.literal("checkout.completed"),
    checkoutRef: z.string().min(1),
    card: z.object({
      ref: z.string().min(1),
      brand: z.string().min(1),
      last4: z.string().regex(/^\d{4}$/),
      expMonth: z.number().int().min(1).max(12),
      expYear: z.number().int().min(2000).max(2100),
    }),
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("checkout.failed"),
    checkoutRef: z.string().min(1),
    reason: z.string().min(1),
  }),
]);

export class TestPaymentProvider implements PaymentProvider {
  readonly code = "test";
  readonly testMode = true;

  constructor(private readonly options: { secret: string; appUrl: string; now?: () => Date }) {
    if (options.secret.length < 32)
      throw new Error("The test provider's webhook secret must be at least 32 characters");
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  async createCheckout(request: CheckoutRequest): Promise<CheckoutResult> {
    const providerRef = `tc_${randomBytes(12).toString("hex")}`;
    const url = new URL(`/test-gateway/${providerRef}`, this.options.appUrl);
    url.searchParams.set("return", request.returnUrl);
    url.searchParams.set("lang", request.locale);
    return { providerRef, redirectUrl: url.toString(), expiresAt: new Date(this.now().getTime() + 3_600_000) };
  }

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    const providerRef = `tch_${request.idempotencyKey}`;
    if (request.cardRef.startsWith("tm_ok_")) return { providerRef, status: "succeeded", failureReason: null };
    return { providerRef, status: "failed", failureReason: "card_declined" };
  }

  async refund(request: RefundRequest): Promise<ChargeResult> {
    return { providerRef: `trf_${request.idempotencyKey}`, status: "succeeded", failureReason: null };
  }

  /** What the hosted page posts back: the signed webhook for the chosen card. */
  signedEvent(checkoutRef: string, card: TestCard): { body: string; headers: Record<string, string> } {
    const chosen = TEST_CARDS[card];
    const now = this.now();
    const payload: WebhookEvent =
      chosen.outcome === null
        ? { id: `tev_${randomBytes(8).toString("hex")}`, type: "checkout.failed", checkoutRef, reason: "card_declined" }
        : {
            id: `tev_${randomBytes(8).toString("hex")}`,
            type: "checkout.completed",
            checkoutRef,
            card: {
              ref: `tm_${chosen.outcome}_${randomBytes(8).toString("hex")}`,
              brand: chosen.brand,
              last4: chosen.last4,
              expMonth: 12,
              expYear: now.getUTCFullYear() + 3,
            },
          };
    const body = JSON.stringify(payload);
    return { body, headers: { [TEST_SIGNATURE_HEADER]: this.sign(body, Math.floor(now.getTime() / 1000)) } };
  }

  private sign(body: string, timestamp: number): string {
    const mac = createHmac("sha256", this.options.secret).update(`${timestamp}.${body}`).digest("hex");
    return `t=${timestamp},v1=${mac}`;
  }

  async parseWebhook(rawBody: string, headers: Headers): Promise<WebhookEvent> {
    const header = headers.get(TEST_SIGNATURE_HEADER) ?? "";
    const parts = Object.fromEntries(header.split(",").map((p) => p.split("=", 2) as [string, string]));
    const timestamp = Number(parts.t);
    if (!Number.isInteger(timestamp) || !parts.v1) throw new WebhookSignatureError();
    if (Math.abs(this.now().getTime() / 1000 - timestamp) > TOLERANCE_SECONDS) {
      throw new WebhookSignatureError("Webhook timestamp outside the tolerance");
    }
    const expected = Buffer.from(this.sign(rawBody, timestamp).split("v1=")[1]!, "hex");
    const given = Buffer.from(parts.v1, "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new WebhookSignatureError();
    const parsed = event.safeParse(JSON.parse(rawBody));
    if (!parsed.success) throw new WebhookSignatureError("Malformed webhook event");
    return parsed.data;
  }
}
