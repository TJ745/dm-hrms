/**
 * Payment-provider interface (D34). Card entry happens on a provider-controlled form (a hosted
 * page, or Moyasar Form posting straight to Moyasar, D88), so card data never reaches Dm HR: we keep only the provider's token and the
 * card's brand, last four digits and expiry. A gateway (Q3) is added by implementing this.
 */
export interface CheckoutRequest {
  /** Our checkout session ID, echoed back in the webhook. */
  reference: string;
  customerEmail: string;
  /** Where the provider sends the browser afterwards. */
  returnUrl: string;
  locale: "ar" | "en";
}

export interface CheckoutResult {
  providerRef: string;
  redirectUrl: string;
  expiresAt: Date;
}

export interface SavedCard {
  /** The provider's token for charging the card later. */
  ref: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

export type WebhookEvent =
  | { id: string; type: "checkout.completed"; checkoutRef: string; card: SavedCard }
  | { id: string; type: "checkout.failed"; checkoutRef: string; reason: string }
  /** Verified but not about a checkout (renewal charges, voids): recorded and acknowledged only. */
  | { id: string; type: "ignored"; reason: string };

export interface ChargeRequest {
  cardRef: string;
  /** 2 decimals, VAT included. */
  amount: string;
  currency: "SAR";
  description: string;
  /** The provider must return the same result for a repeated key. */
  idempotencyKey: string;
}

export interface ChargeResult {
  providerRef: string;
  status: "succeeded" | "failed";
  failureReason: string | null;
}

export interface RefundRequest {
  chargeRef: string;
  amount: string;
  idempotencyKey: string;
}

export interface PaymentProvider {
  readonly code: string;
  /** True for the test provider: the UI says that no real payment is taken. */
  readonly testMode: boolean;
  createCheckout(request: CheckoutRequest): Promise<CheckoutResult>;
  charge(request: ChargeRequest): Promise<ChargeResult>;
  refund(request: RefundRequest): Promise<ChargeResult>;
  /**
   * Verifies and parses the event; a provider without signatures re-reads the payment from its
   * API. Throws WebhookSignatureError when it doesn't verify.
   */
  parseWebhook(rawBody: string, headers: Headers): Promise<WebhookEvent>;
}

export class WebhookSignatureError extends Error {
  constructor(message = "Invalid webhook signature") {
    super(message);
    this.name = "WebhookSignatureError";
  }
}
