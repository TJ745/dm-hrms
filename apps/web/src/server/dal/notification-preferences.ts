import "server-only";
import type { DbClient } from "@dmhr/database";
import {
  DELIVERY_CHANNELS,
  type DeliveryChannel,
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
  isMandatory,
  isNotificationCategory,
  wants,
} from "@dmhr/notifications";
import { audit } from "../audit";
import { type TenantContext, inTenant } from "../context";
import { DomainError } from "../result";

/**
 * A member's notification preferences (MODULES P; D71, D72): email and push per category, in
 * this workspace. No row means the category's default. In-app notifications are always kept;
 * security emails can't be turned off.
 */
export type PreferenceRow = {
  category: NotificationCategory;
  channels: Record<DeliveryChannel, { enabled: boolean; mandatory: boolean }>;
};

export async function myPreferences(db: DbClient, ctx: TenantContext): Promise<PreferenceRow[]> {
  const rows = await inTenant(db, ctx, (tx) =>
    tx.notificationPreference.findMany({
      where: { tenantId: ctx.tenantId, membershipId: ctx.membershipId },
      select: { category: true, channel: true, enabled: true },
    }),
  );
  const choice = new Map(rows.map((r) => [`${r.category}:${r.channel}`, r.enabled]));
  return NOTIFICATION_CATEGORIES.map((category) => ({
    category,
    channels: Object.fromEntries(
      DELIVERY_CHANNELS.map((channel) => [
        channel,
        {
          enabled: wants(category, channel, choice.get(`${category}:${channel}`)),
          mandatory: isMandatory(category, channel),
        },
      ]),
    ) as PreferenceRow["channels"],
  }));
}

export async function setMyPreference(
  db: DbClient,
  ctx: TenantContext,
  input: { category: string; channel: DeliveryChannel; enabled: boolean },
): Promise<void> {
  if (!isNotificationCategory(input.category)) throw new DomainError("NOT_FOUND");
  if (isMandatory(input.category, input.channel) && !input.enabled) {
    throw new DomainError("BUSINESS_RULE", "errors.notifications.mandatory");
  }
  await inTenant(db, ctx, async (tx) => {
    await tx.notificationPreference.upsert({
      where: {
        tenantId_membershipId_category_channel: {
          tenantId: ctx.tenantId,
          membershipId: ctx.membershipId,
          category: input.category,
          channel: input.channel,
        },
      },
      create: {
        tenantId: ctx.tenantId,
        membershipId: ctx.membershipId,
        category: input.category,
        channel: input.channel,
        enabled: input.enabled,
      },
      update: { enabled: input.enabled },
    });
    await audit(tx, ctx, {
      action: "notification.preference.set",
      entityType: "tenant_membership",
      entityId: ctx.membershipId,
      changes: { category: input.category, channel: input.channel, enabled: input.enabled },
    });
  });
}
