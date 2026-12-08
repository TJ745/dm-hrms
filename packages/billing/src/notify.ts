import type { Tx } from "@dmhr/database";

/** Billing emails (templates in @dmhr/notifications, wording in packages/i18n `email.*`). */
export type BillingEmail =
  | "trial_ending"
  | "trial_ended"
  | "payment_failed"
  | "subscription_suspended"
  | "subscription_cancelled"
  | "invoice_issued"
  | "credit_note_issued"
  | "support_access_requested";

const isLocale = (v: string | null | undefined): v is "ar" | "en" => v === "ar" || v === "en";

/**
 * Queues an email to every active account owner of the tenant, and to the billing contact on
 * the billing profile when that is someone else (ADR-0007: same transaction as the change).
 * Each owner gets it in their own language.
 */
export async function emailOwners(
  tx: Tx,
  tenantId: string,
  template: BillingEmail,
  params: Record<string, string | null>,
  options: { includeBillingContact?: boolean } = {},
): Promise<number> {
  // Sequential: one transaction is one connection, which runs one query at a time.
  const tenant = await tx.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { name: true, defaultLocale: true },
  });
  const owners = await tx.tenantMembership.findMany({
    where: {
      tenantId,
      status: "active",
      isSupportGrant: false,
      roles: { some: { role: { isOwnerRole: true } } },
    },
    select: { user: { select: { email: true, locale: true } } },
  });
  const profile =
    options.includeBillingContact === false
      ? null
      : await tx.tenantBillingProfile.findUnique({ where: { tenantId }, select: { billingEmail: true } });
  const fallback = isLocale(tenant.defaultLocale) ? tenant.defaultLocale : "ar";
  const recipients = new Map<string, "ar" | "en">();
  for (const o of owners)
    recipients.set(o.user.email.toLowerCase(), isLocale(o.user.locale) ? o.user.locale : fallback);
  if (profile && !recipients.has(profile.billingEmail.toLowerCase()))
    recipients.set(profile.billingEmail.toLowerCase(), fallback);
  if (recipients.size === 0) return 0;
  await tx.outboxEvent.createMany({
    data: [...recipients].map(([to, locale]) => ({
      tenantId,
      type: "email.send",
      payload: { to, locale, template, params: { tenantName: tenant.name, ...params } },
    })),
  });
  return recipients.size;
}

/** Outbox events billing adds (worker routes, ADR-0007). */
export const BILLING_EVENTS = {
  /** An invoice or credit note awaits ZATCA clearance. */
  zatcaSubmit: "billing.zatca_submit",
  /** ZATCA cleared a document: render its PDF and email it. */
  documentCleared: "billing.document_cleared",
} as const;
