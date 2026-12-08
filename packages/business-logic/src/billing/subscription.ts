/**
 * Subscription state machine (MODULES.md §A, PRD §3.3, D37).
 * The tenant's status mirrors the subscription's, plus `pending_verification`
 * before it and `purged` after it.
 */
export const SUBSCRIPTION_STATUSES = ["trialing", "active", "past_due", "suspended", "cancelled"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** Why a subscription is suspended. A platform suspension is lifted only by a super admin. */
export const SUSPENSION_CAUSES = ["trial_expired", "payment_failed", "platform"] as const;
export type SuspensionCause = (typeof SUSPENSION_CAUSES)[number];

export interface SubscriptionState {
  status: SubscriptionStatus;
  suspension: SuspensionCause | null;
}

export type SubscriptionEvent =
  /** The owner subscribed: payment method saved and the first invoice paid (or SAR 0, D38). */
  | { type: "subscribe" }
  /** A renewal charge failed: the 7-day grace period starts (Q12). */
  | { type: "payment_failed" }
  /** An outstanding invoice was paid. */
  | { type: "payment_succeeded" }
  /** The grace period ended without payment. */
  | { type: "grace_expired" }
  /** The trial ended without a subscription (D37). */
  | { type: "trial_expired" }
  /** A super admin extended the trial. */
  | { type: "trial_extended" }
  /** The period ended with `cancel_at_period_end` set. */
  | { type: "period_ended_cancelled" }
  | { type: "platform_suspend" }
  /** A super admin lifted a suspension; the service decides the status to return to. */
  | { type: "platform_reactivate"; to: "trialing" | "active" | "past_due" }
  | { type: "platform_cancel" };

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: SubscriptionState,
    readonly event: SubscriptionEvent["type"],
  ) {
    super(`Invalid subscription transition: ${event} from ${from.status}`);
    this.name = "InvalidTransitionError";
  }
}

const ok = (status: SubscriptionStatus, suspension: SuspensionCause | null = null): SubscriptionState => ({
  status,
  suspension,
});

export function transition(state: SubscriptionState, event: SubscriptionEvent): SubscriptionState {
  const { status, suspension } = state;
  const billingSuspension = status === "suspended" && suspension !== "platform";
  switch (event.type) {
    case "subscribe":
      if (status === "trialing" || (billingSuspension && suspension === "trial_expired")) return ok("active");
      break;
    case "payment_failed":
      if (status === "active") return ok("past_due");
      if (status === "past_due") return state;
      break;
    case "payment_succeeded":
      if (status === "past_due" || (billingSuspension && suspension === "payment_failed")) return ok("active");
      if (status === "active") return state;
      break;
    case "grace_expired":
      if (status === "past_due") return ok("suspended", "payment_failed");
      break;
    case "trial_expired":
      if (status === "trialing") return ok("suspended", "trial_expired");
      break;
    case "trial_extended":
      if (status === "trialing" || (billingSuspension && suspension === "trial_expired")) return ok("trialing");
      break;
    case "period_ended_cancelled":
      if (status !== "cancelled") return ok("cancelled");
      break;
    case "platform_suspend":
      if (status === "trialing" || status === "active" || status === "past_due") return ok("suspended", "platform");
      if (status === "suspended") return ok("suspended", "platform");
      break;
    case "platform_reactivate":
      if (status === "suspended") return ok(event.to);
      break;
    case "platform_cancel":
      if (status !== "cancelled") return ok("cancelled");
      break;
  }
  throw new InvalidTransitionError(state, event.type);
}

/** Statuses in which members can use the workspace normally. */
export function hasFullAccess(status: SubscriptionStatus): boolean {
  return status === "trialing" || status === "active" || status === "past_due";
}
