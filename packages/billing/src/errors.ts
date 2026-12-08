import type { LimitBlocker } from "@dmhr/business-logic";

export type BillingErrorCode =
  | "SELLER_NOT_CONFIGURED"
  | "BILLING_PROFILE_REQUIRED"
  | "PLAN_NOT_AVAILABLE"
  | "DOWNGRADE_BLOCKED"
  | "INVALID_STATE"
  | "NO_PAYMENT_METHOD"
  | "NOT_FOUND"
  | "ZATCA_NOT_CONFIGURED";

/** A billing rule refused the action. The web layer maps it to a localized message. */
export class BillingError extends Error {
  constructor(
    readonly code: BillingErrorCode,
    readonly details?: { blockers?: LimitBlocker[] },
  ) {
    super(code);
    this.name = "BillingError";
  }
}
