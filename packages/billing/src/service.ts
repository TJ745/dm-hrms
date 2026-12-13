import {
  type BillingInterval as Interval,
  type LimitCode,
  type Period,
  type SubscriptionEvent,
  Decimal,
  downgradeBlockers,
  dueTrialReminder,
  effectiveLimits,
  graceEndsAt,
  nextDunningAction,
  periodBoundary,
  periodContaining,
  planChange,
} from "@dmhr/business-logic";
import { type DbClient, type Tx, uuidv7 } from "@dmhr/database";
import { type FeatureCode } from "@dmhr/permissions";
import { type DocumentLineInput, issueDocument } from "./documents";
import { BillingError } from "./errors";
import { applyEvent, lockSubscription, type LifecycleOptions } from "./lifecycle";
import { emailOwners } from "./notify";
import type { PaymentProvider, WebhookEvent } from "./provider/types";
import { activeEmployees, measureUsage, type QuantityMeter } from "./usage";

const DAY = 86_400_000;
const TX = { isolationLevel: "ReadCommitted", maxWait: 5_000, timeout: 20_000 } as const;

export type BillingDeps = {
  /** The platform client (dmhr_platform): billing spans tenants (ARCHITECTURE §6.2). */
  db: DbClient;
  provider: PaymentProvider;
  appUrl: string;
  now?: () => Date;
  /** The billable quantity (D38). Injected so tests can bill employees before Phase 8 exists. */
  quantity?: QuantityMeter;
};

export type Actor = { userId: string; ip?: string | null; requestId?: string | null };

export type CheckoutInput = {
  tenantId: string;
  membershipId: string;
  customerEmail: string;
  locale: "ar" | "en";
  /** Must be inside APP_URL; checked by the caller. */
  returnUrl: string;
} & (
  | { purpose: "subscribe"; planVersionId: string; interval: Interval }
  | { purpose: "update_method" }
  | { purpose: "pay_invoice"; invoiceId: string }
);

export type ChargeOutcome = "paid" | "failed" | "no_method" | "nothing_due";

export type TickSummary = {
  checked: number;
  actions: Record<string, number>;
  errors: { tenantId: string; error: string }[];
};

type PlanVersionRow = {
  id: string;
  monthlyPrice: { toString(): string };
  annualPrice: { toString(): string };
  plan: { nameAr: string; nameEn: string };
};

const INTERVAL_TEXT = { monthly: { en: "monthly", ar: "شهري" }, annual: { en: "annual", ar: "سنوي" } } as const;

function unitPrice(version: PlanVersionRow, interval: Interval): string {
  return new Decimal((interval === "monthly" ? version.monthlyPrice : version.annualPrice).toString()).toFixed(2);
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

function planLine(version: PlanVersionRow, interval: Interval, period: Period, quantity: number, price: string) {
  return {
    descriptionEn: `${version.plan.nameEn} plan (${INTERVAL_TEXT[interval].en}), per active employee, ${ymd(period.start)} to ${ymd(period.end)}`,
    descriptionAr: `خطة ${version.plan.nameAr} (${INTERVAL_TEXT[interval].ar})، لكل موظف نشط، من ${ymd(period.start)} إلى ${ymd(period.end)}`,
    quantity,
    unitPrice: price,
  } satisfies DocumentLineInput;
}

/**
 * Subscriptions and billing (MODULES A, PRD §4). Every write goes through here, on the
 * platform role, with the subscription row locked. Calls to the payment provider happen
 * after the transaction that records what is owed commits, so a slow gateway never holds
 * database locks; a pending payment row makes a retried charge reuse its idempotency key.
 */
export class BillingService {
  private readonly db: DbClient;
  private readonly provider: PaymentProvider;
  private readonly quantity: QuantityMeter;

  constructor(private readonly deps: BillingDeps) {
    this.db = deps.db;
    this.provider = deps.provider;
    this.quantity = deps.quantity ?? activeEmployees;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn, TX);
  }

  private async billingLink(tx: Tx, tenantId: string): Promise<string> {
    const t = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { slug: true } });
    return `${this.deps.appUrl}/${t.slug}/billing`;
  }

  /** A published version of an active plan. */
  private async availableVersion(
    tx: Tx,
    planVersionId: string,
  ): Promise<PlanVersionRow & { limits: { limitCode: string; value: number }[] }> {
    const version = await tx.planVersion.findFirst({
      where: { id: planVersionId, publishedAt: { not: null }, plan: { status: "active" } },
      select: {
        id: true,
        monthlyPrice: true,
        annualPrice: true,
        plan: { select: { nameAr: true, nameEn: true } },
        limits: { select: { limitCode: true, value: true } },
      },
    });
    if (!version) throw new BillingError("PLAN_NOT_AVAILABLE");
    return version;
  }

  /** The limits a plan version would give this tenant, with its overrides (MODULES A: downgrade rule). */
  private async assertFits(tx: Tx, tenantId: string, limits: { limitCode: string; value: number }[]): Promise<void> {
    const overrides = await tx.tenantLimitOverride.findMany({ where: { tenantId } });
    const effective = effectiveLimits(
      limits.map((l) => ({ code: l.limitCode, value: l.value })),
      overrides.map((o) => ({ code: o.limitCode, value: o.value })),
    );
    const blockers = downgradeBlockers(await measureUsage(tx, tenantId), effective);
    if (blockers.length > 0) throw new BillingError("DOWNGRADE_BLOCKED", { blockers });
  }

  // --- Checkout and webhooks -------------------------------------------------------------

  /** Starts a hosted checkout that saves a card (D34). Returns the provider's page to redirect to. */
  async startCheckout(input: CheckoutInput): Promise<{ redirectUrl: string }> {
    const sessionId = uuidv7();
    const checkout = await this.tx(async (tx) => {
      const sub = await tx.subscription.findUniqueOrThrow({ where: { tenantId: input.tenantId } });
      if (sub.status === "cancelled") throw new BillingError("INVALID_STATE");
      let planVersionId: string | null = null;
      let interval: Interval | null = null;
      let invoiceId: string | null = null;
      if (input.purpose === "subscribe") {
        const subscribable =
          sub.status === "trialing" || (sub.status === "suspended" && sub.suspensionCause === "trial_expired");
        if (!subscribable) throw new BillingError("INVALID_STATE");
        const version = await this.availableVersion(tx, input.planVersionId);
        await this.assertFits(tx, input.tenantId, version.limits);
        planVersionId = version.id;
        interval = input.interval;
      } else if (input.purpose === "pay_invoice") {
        const invoice = await tx.invoice.findFirst({
          where: { id: input.invoiceId, tenantId: input.tenantId, kind: "invoice", status: "issued" },
          select: { id: true },
        });
        if (!invoice) throw new BillingError("NOT_FOUND");
        invoiceId = invoice.id;
      }
      if (!(await tx.tenantBillingProfile.findUnique({ where: { tenantId: input.tenantId }, select: { id: true } }))) {
        throw new BillingError("BILLING_PROFILE_REQUIRED");
      }
      return { planVersionId, interval, invoiceId };
    });

    const result = await this.provider.createCheckout({
      reference: sessionId,
      customerEmail: input.customerEmail,
      returnUrl: input.returnUrl,
      locale: input.locale,
    });
    await this.db.checkoutSession.create({
      data: {
        id: sessionId,
        tenantId: input.tenantId,
        provider: this.provider.code,
        providerRef: result.providerRef,
        purpose: input.purpose,
        planVersionId: checkout.planVersionId,
        interval: checkout.interval,
        invoiceId: checkout.invoiceId,
        createdByMembershipId: input.membershipId,
        expiresAt: result.expiresAt,
      },
      select: { id: true },
    });
    return { redirectUrl: result.redirectUrl };
  }

  /**
   * Handles a provider webhook: verified, recorded once (duplicates are acknowledged and
   * ignored), then applied. Throws WebhookSignatureError for a bad signature.
   */
  async handleWebhook(rawBody: string, headers: Headers): Promise<{ eventId: string; duplicate: boolean }> {
    const event = await this.provider.parseWebhook(rawBody, headers);
    // A shared secret in the body (Moyasar's secret_token) is never stored.
    const { secret_token: _secret, ...payload } = JSON.parse(rawBody) as Record<string, unknown>;
    return this.applyProviderEvent(event, payload);
  }

  /**
   * Records and applies an event the provider has already verified: a webhook, or a payment
   * read back from the provider's API when the payer returns (D88). Same event ID, same effect.
   */
  async applyProviderEvent(event: WebhookEvent, payload: object): Promise<{ eventId: string; duplicate: boolean }> {
    const recorded = await this.db.paymentWebhookEvent.createMany({
      data: [{ provider: this.provider.code, eventId: event.id, type: event.type, payload: payload as never }],
      skipDuplicates: true,
    });
    const row = await this.db.paymentWebhookEvent.findUniqueOrThrow({
      where: { provider_eventId: { provider: this.provider.code, eventId: event.id } },
      select: { id: true, processedAt: true },
    });
    if (recorded.count === 0 && row.processedAt) return { eventId: event.id, duplicate: true };
    try {
      await this.applyWebhook(event);
      await this.db.paymentWebhookEvent.update({
        where: { id: row.id },
        data: { processedAt: this.now(), error: null },
      });
    } catch (error) {
      await this.db.paymentWebhookEvent.update({
        where: { id: row.id },
        data: { error: error instanceof Error ? error.message.slice(0, 500) : String(error) },
      });
      throw error;
    }
    return { eventId: event.id, duplicate: false };
  }

  private async applyWebhook(event: WebhookEvent): Promise<void> {
    if (event.type === "ignored") return;
    const now = this.now();
    const followUp = await this.tx(async (tx) => {
      const checkout = await tx.checkoutSession.findUnique({
        where: { provider_providerRef: { provider: this.provider.code, providerRef: event.checkoutRef } },
      });
      if (!checkout || checkout.status !== "open") return null;
      await lockSubscription(tx, checkout.tenantId);
      if (event.type === "checkout.failed") {
        await tx.checkoutSession.update({
          where: { id: checkout.id },
          data: { status: "failed", failureReason: event.reason, completedAt: now },
        });
        return null;
      }
      if (checkout.expiresAt <= now) {
        await tx.checkoutSession.update({ where: { id: checkout.id }, data: { status: "expired" } });
        return null;
      }
      const method = await tx.paymentMethod.upsert({
        where: { provider_providerRef: { provider: this.provider.code, providerRef: event.card.ref } },
        create: {
          tenantId: checkout.tenantId,
          provider: this.provider.code,
          providerRef: event.card.ref,
          brand: event.card.brand,
          last4: event.card.last4,
          expMonth: event.card.expMonth,
          expYear: event.card.expYear,
        },
        update: {},
        select: { id: true },
      });
      await tx.paymentMethod.updateMany({
        where: { tenantId: checkout.tenantId, id: { not: method.id }, removedAt: null },
        data: { removedAt: now },
      });
      await tx.subscription.update({
        where: { tenantId: checkout.tenantId },
        data: { paymentMethodId: method.id, provider: this.provider.code },
      });
      await tx.checkoutSession.update({
        where: { id: checkout.id },
        data: { status: "completed", completedAt: now, paymentMethodId: method.id },
      });
      if (checkout.purpose === "subscribe") {
        await this.subscribeInTx(tx, checkout.tenantId, checkout.planVersionId!, checkout.interval!, now, {
          now,
          actorUserId: null,
        });
      }
      return checkout.tenantId;
    });
    if (followUp) await this.collect(followUp);
  }

  private async subscribeInTx(
    tx: Tx,
    tenantId: string,
    planVersionId: string,
    interval: Interval,
    now: Date,
    options: LifecycleOptions,
  ): Promise<void> {
    const version = await this.availableVersion(tx, planVersionId);
    const period = { start: now, end: periodBoundary(now, interval, 1) };
    await tx.subscription.update({
      where: { tenantId },
      data: {
        planVersionId: version.id,
        interval,
        anchorAt: now,
        currentPeriodStart: period.start,
        currentPeriodEnd: period.end,
        cancelAtPeriodEnd: false,
      },
    });
    await applyEvent(tx, tenantId, { type: "subscribe" }, options);
    const quantity = await this.quantity(tx, tenantId);
    await issueDocument(tx, {
      tenantId,
      kind: "invoice",
      reason: "subscription_start",
      planVersionId: version.id,
      interval,
      period,
      lines: [planLine(version, interval, period, quantity, unitPrice(version, interval))],
      now,
    });
  }

  // --- Collecting payments ---------------------------------------------------------------

  /**
   * Charges every unpaid invoice with the saved card, then settles the subscription: back to
   * active when nothing is owed, past due when a charge failed while active.
   */
  async collect(tenantId: string): Promise<ChargeOutcome> {
    const unpaid = await this.db.invoice.findMany({
      where: { tenantId, kind: "invoice", status: "issued" },
      orderBy: { issuedAt: "asc" },
      select: { id: true },
    });
    if (unpaid.length === 0) {
      await this.settle(tenantId, true);
      return "nothing_due";
    }
    let outcome: ChargeOutcome = "paid";
    for (const invoice of unpaid) {
      const result = await this.chargeInvoice(invoice.id);
      if (result !== "paid") {
        outcome = result;
        break;
      }
    }
    await this.settle(tenantId, outcome === "paid");
    return outcome;
  }

  private async settle(tenantId: string, allPaid: boolean): Promise<void> {
    const now = this.now();
    await this.tx(async (tx) => {
      await lockSubscription(tx, tenantId);
      const sub = await tx.subscription.findUniqueOrThrow({ where: { tenantId } });
      const options = { now, actorUserId: null };
      if (allPaid) {
        const recovering =
          sub.status === "past_due" || (sub.status === "suspended" && sub.suspensionCause === "payment_failed");
        if (recovering) await applyEvent(tx, tenantId, { type: "payment_succeeded" }, options);
      } else if (sub.status === "active") {
        await applyEvent(tx, tenantId, { type: "payment_failed" }, options);
        await emailOwners(tx, tenantId, "payment_failed", {
          graceEndsAt: graceEndsAt(now).toISOString(),
          link: await this.billingLink(tx, tenantId),
        });
      }
    });
  }

  /** One charge attempt for one invoice. */
  async chargeInvoice(invoiceId: string): Promise<ChargeOutcome> {
    const prepared = await this.tx(async (tx) => {
      const [invoice] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM invoice WHERE id = ${invoiceId}::uuid AND status = 'issued' AND kind = 'invoice' FOR UPDATE`;
      if (!invoice) return null;
      const row = await tx.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        select: {
          tenantId: true,
          number: true,
          total: true,
          tenant: { select: { subscription: { select: { paymentMethod: true } } } },
        },
      });
      const method = row.tenant.subscription?.paymentMethod;
      if (!method || method.removedAt) return { noMethod: true as const };
      // Reuse a pending attempt (a crash after calling the provider): same idempotency key.
      const pending = await tx.payment.findFirst({
        where: { invoiceId, kind: "charge", status: "pending" },
        select: { id: true },
      });
      const paymentId = pending?.id ?? uuidv7();
      if (!pending) {
        await tx.payment.create({
          data: {
            id: paymentId,
            tenantId: row.tenantId,
            invoiceId,
            kind: "charge",
            provider: method.provider,
            amount: row.total,
          },
          select: { id: true },
        });
      }
      return {
        noMethod: false as const,
        paymentId,
        cardRef: method.providerRef,
        amount: new Decimal(row.total.toString()).toFixed(2),
        number: row.number,
      };
    });
    if (!prepared) return "nothing_due";
    if (prepared.noMethod) return "no_method";

    const result = await this.provider.charge({
      cardRef: prepared.cardRef,
      amount: prepared.amount,
      currency: "SAR",
      description: `Dm HR ${prepared.number}`,
      idempotencyKey: prepared.paymentId,
    });
    const now = this.now();
    await this.tx(async (tx) => {
      await tx.payment.update({
        where: { id: prepared.paymentId },
        data: {
          providerRef: result.providerRef,
          status: result.status,
          failureReason: result.failureReason,
          settledAt: now,
        },
      });
      if (result.status === "succeeded") {
        await tx.invoice.update({ where: { id: invoiceId }, data: { status: "paid", paidAt: now } });
      }
    });
    return result.status === "succeeded" ? "paid" : "failed";
  }

  /** Refunds a credit note to the card that paid the original invoice. */
  private async refundCreditNote(creditNoteId: string): Promise<void> {
    const note = await this.db.invoice.findUniqueOrThrow({
      where: { id: creditNoteId },
      select: { tenantId: true, total: true, status: true, originalInvoiceId: true },
    });
    if (note.status !== "issued" || !note.originalInvoiceId) return;
    const charge = await this.db.payment.findFirst({
      where: { invoiceId: note.originalInvoiceId, kind: "charge", status: "succeeded" },
      select: { providerRef: true, provider: true },
    });
    if (!charge?.providerRef) return;
    const paymentId = uuidv7();
    await this.db.payment.create({
      data: {
        id: paymentId,
        tenantId: note.tenantId,
        invoiceId: creditNoteId,
        kind: "refund",
        provider: charge.provider,
        amount: note.total,
      },
      select: { id: true },
    });
    const result = await this.provider.refund({
      chargeRef: charge.providerRef,
      amount: new Decimal(note.total.toString()).toFixed(2),
      idempotencyKey: paymentId,
    });
    const now = this.now();
    await this.tx(async (tx) => {
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          providerRef: result.providerRef,
          status: result.status,
          failureReason: result.failureReason,
          settledAt: now,
        },
      });
      if (result.status === "succeeded") {
        await tx.invoice.update({ where: { id: creditNoteId }, data: { status: "paid", paidAt: now } });
      }
    });
  }

  // --- Owner actions ---------------------------------------------------------------------

  /**
   * Upgrade or downgrade mid-period (PRD §4): a credit note for the unused part of the old
   * plan (refunded), and an invoice for the new plan to the end of the period (charged). A
   * downgrade that the new plan's limits can't hold is refused with what to reduce first.
   */
  async changePlan(tenantId: string, planVersionId: string, interval: Interval, actor: Actor): Promise<void> {
    const now = this.now();
    const docs = await this.tx(async (tx) => {
      await lockSubscription(tx, tenantId);
      const sub = await tx.subscription.findUniqueOrThrow({ where: { tenantId } });
      if (sub.status !== "active" || !sub.interval || !sub.anchorAt || !sub.currentPeriodEnd) {
        throw new BillingError("INVALID_STATE");
      }
      if (sub.planVersionId === planVersionId && sub.interval === interval) throw new BillingError("INVALID_STATE");
      const version = await this.availableVersion(tx, planVersionId);
      await this.assertFits(tx, tenantId, version.limits);

      const period = { start: sub.currentPeriodStart!, end: sub.currentPeriodEnd };
      const billedInvoice = await tx.invoice.findFirst({
        where: {
          tenantId,
          kind: "invoice",
          status: "paid",
          periodStart: { lte: now },
          periodEnd: { gt: now },
        },
        orderBy: { issuedAt: "desc" },
        select: {
          id: true,
          periodStart: true,
          periodEnd: true,
          lines: { select: { quantity: true, unitPrice: true }, orderBy: { position: "asc" }, take: 1 },
        },
      });
      const billedLine = billedInvoice?.lines[0];
      const quantity = await this.quantity(tx, tenantId);
      const intervalChanges = interval !== sub.interval;
      const change = planChange({
        billed:
          billedInvoice && billedLine
            ? {
                period: { start: billedInvoice.periodStart, end: billedInvoice.periodEnd },
                quantity: Number(billedLine.quantity.toString()),
                unitPrice: new Decimal(billedLine.unitPrice.toString()),
              }
            : null,
        next: { planVersionId, interval, unitPrice: unitPrice(version, interval) },
        period,
        quantity,
        at: now,
        newPeriodEnd: (start) => periodBoundary(start, interval, 1),
        intervalChanges,
      });

      const oldVersion = await tx.planVersion.findUniqueOrThrow({
        where: { id: sub.planVersionId },
        select: { id: true, monthlyPrice: true, annualPrice: true, plan: { select: { nameAr: true, nameEn: true } } },
      });
      let creditNote: string | null = null;
      if (change.credit && billedInvoice) {
        const unused = { start: now, end: billedInvoice.periodEnd };
        const doc = await issueDocument(tx, {
          tenantId,
          kind: "credit_note",
          reason: "plan_change",
          originalInvoiceId: billedInvoice.id,
          noteReason: "Plan changed mid-period: unused time credited",
          planVersionId: oldVersion.id,
          interval: sub.interval,
          period: unused,
          lines: [planLine(oldVersion, sub.interval, unused, change.credit.quantity, change.credit.unitPrice)],
          now,
        });
        creditNote = doc?.id ?? null;
      }
      await tx.subscription.update({
        where: { tenantId },
        data: {
          planVersionId: version.id,
          interval,
          ...(intervalChanges
            ? { anchorAt: now, currentPeriodStart: change.period.start, currentPeriodEnd: change.period.end }
            : {}),
          version: { increment: 1 },
        },
      });
      await issueDocument(tx, {
        tenantId,
        kind: "invoice",
        reason: "plan_change",
        planVersionId: version.id,
        interval,
        period: change.period,
        lines: [planLine(version, interval, change.period, change.charge.quantity, change.charge.unitPrice)],
        now,
      });
      await tx.platformAuditLog.createMany({
        data: [
          {
            actorUserId: actor.userId,
            action: "subscription.plan_changed",
            targetTenantId: tenantId,
            details: { from: sub.planVersionId, to: version.id, interval },
            ip: actor.ip ?? null,
            requestId: actor.requestId ?? null,
          },
        ],
      });
      return { creditNote };
    });
    if (docs.creditNote) await this.refundCreditNote(docs.creditNote);
    await this.collect(tenantId);
  }

  /** Cancel at the end of the period, or take that back (MODULES A). */
  async setCancelAtPeriodEnd(tenantId: string, cancel: boolean, actor: Actor): Promise<void> {
    await this.tx(async (tx) => {
      await lockSubscription(tx, tenantId);
      const sub = await tx.subscription.findUniqueOrThrow({ where: { tenantId } });
      if (!sub.interval || sub.status === "cancelled" || sub.status === "trialing")
        throw new BillingError("INVALID_STATE");
      await tx.subscription.update({
        where: { tenantId },
        data: { cancelAtPeriodEnd: cancel, version: { increment: 1 } },
      });
      await tx.platformAuditLog.createMany({
        data: [
          {
            actorUserId: actor.userId,
            action: cancel ? "subscription.cancel_requested" : "subscription.cancel_withdrawn",
            targetTenantId: tenantId,
            ip: actor.ip ?? null,
            requestId: actor.requestId ?? null,
          },
        ],
      });
    });
  }

  // --- Scheduled jobs --------------------------------------------------------------------

  /**
   * The hourly billing run: trial reminders and expiry (D37), renewals, cancellations at
   * period end, and dunning (retries on days 1, 3 and 5, suspension on day 7). Each tenant
   * is handled on its own, so one failure never stops the others.
   */
  async tick(): Promise<TickSummary> {
    const subs = await this.db.subscription.findMany({
      where: { status: { not: "cancelled" }, tenant: { status: { notIn: ["pending_verification", "purged"] } } },
      select: { tenantId: true },
    });
    const summary: TickSummary = { checked: subs.length, actions: {}, errors: [] };
    for (const { tenantId } of subs) {
      try {
        const action = await this.tickTenant(tenantId);
        if (action) summary.actions[action] = (summary.actions[action] ?? 0) + 1;
      } catch (error) {
        summary.errors.push({ tenantId, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return summary;
  }

  /** The billing run for one tenant. Returns what it did, or null. */
  async tickTenant(tenantId: string): Promise<string | null> {
    const now = this.now();
    const step = await this.tx(async (tx): Promise<{ action: string; collect?: boolean } | null> => {
      await lockSubscription(tx, tenantId);
      const sub = await tx.subscription.findUniqueOrThrow({
        where: { tenantId },
        include: { tenant: { select: { trialEndsAt: true } } },
      });
      const options = { now, actorUserId: null };
      const link = await this.billingLink(tx, tenantId);

      if (sub.status === "trialing") {
        const ends = sub.tenant.trialEndsAt;
        if (!ends) return null;
        if (ends <= now) {
          await applyEvent(tx, tenantId, { type: "trial_expired" }, options);
          await emailOwners(tx, tenantId, "trial_ended", { link });
          return { action: "trial_expired" };
        }
        const reminder = dueTrialReminder(ends, sub.trialRemindersSent, now);
        if (!reminder) return null;
        await tx.subscription.update({
          where: { tenantId },
          data: { trialRemindersSent: [...new Set([...sub.trialRemindersSent, ...reminder.markSent])] },
        });
        await emailOwners(tx, tenantId, "trial_ending", {
          days: String(reminder.send),
          trialEndsAt: ends.toISOString(),
          link,
        });
        return { action: "trial_reminder" };
      }

      if (sub.currentPeriodEnd && sub.currentPeriodEnd <= now && sub.cancelAtPeriodEnd) {
        await applyEvent(tx, tenantId, { type: "period_ended_cancelled" }, options);
        const purge = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { purgeAfter: true } });
        await emailOwners(tx, tenantId, "subscription_cancelled", {
          purgeAfter: purge.purgeAfter?.toISOString() ?? null,
          link,
        });
        return { action: "cancelled" };
      }

      if (
        sub.status === "active" &&
        sub.currentPeriodEnd &&
        sub.currentPeriodEnd <= now &&
        sub.interval &&
        sub.anchorAt
      ) {
        // Periods missed while suspended are not billed: the new period is the one containing now.
        const period = periodContaining(sub.anchorAt, sub.interval, now);
        const version = await tx.planVersion.findUniqueOrThrow({
          where: { id: sub.planVersionId },
          select: { id: true, monthlyPrice: true, annualPrice: true, plan: { select: { nameAr: true, nameEn: true } } },
        });
        await tx.subscription.update({
          where: { tenantId },
          data: { currentPeriodStart: period.start, currentPeriodEnd: period.end, version: { increment: 1 } },
        });
        const quantity = await this.quantity(tx, tenantId);
        const doc = await issueDocument(tx, {
          tenantId,
          kind: "invoice",
          reason: "renewal",
          planVersionId: version.id,
          interval: sub.interval,
          period,
          lines: [planLine(version, sub.interval, period, quantity, unitPrice(version, sub.interval))],
          now,
        });
        return { action: doc ? "renewed" : "renewed_zero", collect: !!doc };
      }

      if (sub.status === "past_due" && sub.pastDueSince) {
        const next = nextDunningAction(sub.pastDueSince, sub.dunningRetries, now);
        if (next.kind === "suspend") {
          await applyEvent(tx, tenantId, { type: "grace_expired" }, options);
          await emailOwners(tx, tenantId, "subscription_suspended", { link });
          return { action: "suspended" };
        }
        if (next.kind === "retry") {
          await tx.subscription.update({ where: { tenantId }, data: { dunningRetries: next.attempt } });
          return { action: "dunning_retry", collect: true };
        }
      }
      return null;
    });
    if (!step) return null;
    if (step.collect) {
      const outcome = await this.collect(tenantId);
      if (step.action === "dunning_retry" && outcome !== "paid" && outcome !== "nothing_due") {
        await this.tx(async (tx) => {
          const sub = await tx.subscription.findUniqueOrThrow({ where: { tenantId }, select: { pastDueSince: true } });
          await emailOwners(tx, tenantId, "payment_failed", {
            graceEndsAt: sub.pastDueSince ? graceEndsAt(sub.pastDueSince).toISOString() : null,
            link: await this.billingLink(tx, tenantId),
          });
        });
      }
    }
    return step.action;
  }

  /** Daily usage snapshot for every live tenant (PRD §4). Returns the number written. */
  async snapshotUsage(): Promise<number> {
    const now = this.now();
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const tenants = await this.db.tenant.findMany({
      where: { status: { notIn: ["purged"] } },
      select: { id: true },
    });
    let written = 0;
    for (const t of tenants) {
      await this.tx(async (tx) => {
        const u = await measureUsage(tx, t.id);
        const data = {
          activeEmployees: u.active_employees,
          companies: u.companies,
          branches: u.branches,
          adminUsers: u.admin_users,
          storageBytes: BigInt(u.storageBytes),
        };
        await tx.usageSnapshot.upsert({
          where: { tenantId_date: { tenantId: t.id, date } },
          create: { tenantId: t.id, date, ...data },
          update: data,
        });
      });
      written += 1;
    }
    return written;
  }

  // --- Platform actions (super admins; MODULES A) -----------------------------------------

  private async platformEvent(tenantId: string, event: SubscriptionEvent, actor: Actor, reason: string) {
    await this.tx(async (tx) => {
      await lockSubscription(tx, tenantId);
      await applyEvent(tx, tenantId, event, {
        now: this.now(),
        actorUserId: actor.userId,
        reason,
        ip: actor.ip,
        requestId: actor.requestId,
      });
    });
  }

  /** Suspends a tenant (reason required). Tenant data is never changed. */
  suspend(tenantId: string, reason: string, actor: Actor): Promise<void> {
    return this.platformEvent(tenantId, { type: "platform_suspend" }, actor, reason);
  }

  /** Lifts a suspension, back to the state billing says the tenant is in. */
  async reactivate(tenantId: string, reason: string, actor: Actor): Promise<void> {
    const now = this.now();
    const target = await this.tx(async (tx) => {
      const sub = await tx.subscription.findUniqueOrThrow({
        where: { tenantId },
        include: { tenant: { select: { trialEndsAt: true } } },
      });
      if (sub.status !== "suspended") throw new BillingError("INVALID_STATE");
      if (sub.interval) {
        const unpaid = await tx.invoice.count({ where: { tenantId, kind: "invoice", status: "issued" } });
        return unpaid > 0 ? ("past_due" as const) : ("active" as const);
      }
      if (sub.tenant.trialEndsAt && sub.tenant.trialEndsAt > now) return "trialing" as const;
      throw new BillingError("INVALID_STATE"); // an expired trial: extend it instead
    });
    await this.tx(async (tx) => {
      await lockSubscription(tx, tenantId);
      await applyEvent(
        tx,
        tenantId,
        { type: "platform_reactivate", to: target },
        {
          now,
          actorUserId: actor.userId,
          reason,
          ip: actor.ip,
          requestId: actor.requestId,
        },
      );
      if (target === "past_due") {
        await tx.subscription.update({ where: { tenantId }, data: { pastDueSince: now, dunningRetries: 0 } });
      }
    });
  }

  /** Cancels at once: read-only export for 90 days (Q12). */
  cancelNow(tenantId: string, reason: string, actor: Actor): Promise<void> {
    return this.platformEvent(tenantId, { type: "platform_cancel" }, actor, reason);
  }

  /** Extends the trial by `days` from its end (or from now when it has ended). */
  async extendTrial(tenantId: string, days: number, reason: string, actor: Actor): Promise<Date> {
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new BillingError("INVALID_STATE");
    const now = this.now();
    return this.tx(async (tx) => {
      await lockSubscription(tx, tenantId);
      const sub = await tx.subscription.findUniqueOrThrow({
        where: { tenantId },
        include: { tenant: { select: { trialEndsAt: true } } },
      });
      const from = sub.tenant.trialEndsAt && sub.tenant.trialEndsAt > now ? sub.tenant.trialEndsAt : now;
      const ends = new Date(from.getTime() + days * DAY);
      await applyEvent(
        tx,
        tenantId,
        { type: "trial_extended" },
        {
          now,
          actorUserId: actor.userId,
          reason,
          ip: actor.ip,
          requestId: actor.requestId,
        },
      );
      await tx.tenant.update({ where: { id: tenantId }, data: { trialEndsAt: ends } });
      await tx.subscription.update({ where: { tenantId }, data: { trialRemindersSent: [] } });
      return ends;
    });
  }

  /** Sets (true/false) or clears (null) a per-tenant feature override. */
  async setFeatureOverride(
    tenantId: string,
    featureCode: FeatureCode,
    enabled: boolean | null,
    reason: string,
    actor: Actor,
  ): Promise<void> {
    await this.tx(async (tx) => {
      if (enabled === null) {
        await tx.tenantFeatureOverride.deleteMany({ where: { tenantId, featureCode } });
      } else {
        await tx.tenantFeatureOverride.upsert({
          where: { tenantId_featureCode: { tenantId, featureCode } },
          create: { tenantId, featureCode, enabled, reason, setBy: actor.userId },
          update: { enabled, reason, setBy: actor.userId, setAt: this.now() },
        });
      }
      await tx.platformAuditLog.createMany({
        data: [
          {
            actorUserId: actor.userId,
            action: "tenant.feature_override",
            targetTenantId: tenantId,
            details: { featureCode, enabled, reason },
            ip: actor.ip ?? null,
            requestId: actor.requestId ?? null,
          },
        ],
      });
    });
  }

  /** Sets a limit override (a number, or null for unlimited), or removes it (`undefined`). */
  async setLimitOverride(
    tenantId: string,
    limitCode: LimitCode,
    value: number | null | undefined,
    reason: string,
    actor: Actor,
  ): Promise<void> {
    await this.tx(async (tx) => {
      if (value === undefined) {
        await tx.tenantLimitOverride.deleteMany({ where: { tenantId, limitCode } });
      } else {
        await tx.tenantLimitOverride.upsert({
          where: { tenantId_limitCode: { tenantId, limitCode } },
          create: { tenantId, limitCode, value, reason, setBy: actor.userId },
          update: { value, reason, setBy: actor.userId, setAt: this.now() },
        });
      }
      await tx.platformAuditLog.createMany({
        data: [
          {
            actorUserId: actor.userId,
            action: "tenant.limit_override",
            targetTenantId: tenantId,
            details: { limitCode, value: value ?? null, removed: value === undefined, reason },
            ip: actor.ip ?? null,
            requestId: actor.requestId ?? null,
          },
        ],
      });
    });
  }
}
