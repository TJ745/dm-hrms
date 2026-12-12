/**
 * Notification categories and their default channels (MODULES P event matrix; D71, D72).
 * In-app notifications are always kept: the inbox is the record. A member's preference row
 * overrides a default, except where the channel is mandatory.
 */
export const NOTIFICATION_CATEGORIES = [
  "approvals",
  "requests",
  "documents",
  "employees",
  "attendance",
  "payroll",
  "announcements",
  "reports",
  "account",
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const DELIVERY_CHANNELS = ["email", "push"] as const;
export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];

type Defaults = Record<DeliveryChannel, boolean>;

export const CHANNEL_DEFAULTS: Record<NotificationCategory, Defaults> = {
  approvals: { email: true, push: true },
  requests: { email: true, push: true },
  documents: { email: true, push: false },
  employees: { email: true, push: false },
  attendance: { email: false, push: true },
  payroll: { email: true, push: true },
  announcements: { email: false, push: true },
  /** Report exports are ready or failed (Phase 16, D79): in-app and push; the file link stays in the app. */
  reports: { email: false, push: true },
  account: { email: true, push: false },
};

/** Channels a member can't turn off (security notifications, MODULES P). */
export const MANDATORY: Partial<Record<NotificationCategory, readonly DeliveryChannel[]>> = { account: ["email"] };

export function isNotificationCategory(value: string): value is NotificationCategory {
  return (NOTIFICATION_CATEGORIES as readonly string[]).includes(value);
}

export function isMandatory(category: string, channel: DeliveryChannel): boolean {
  return isNotificationCategory(category) && (MANDATORY[category]?.includes(channel) ?? false);
}

/** Whether a notification of this category goes out on the channel, given the member's choice. */
export function wants(category: string, channel: DeliveryChannel, choice: boolean | undefined): boolean {
  if (!isNotificationCategory(category)) return false;
  if (isMandatory(category, channel)) return true;
  return choice ?? CHANNEL_DEFAULTS[category][channel];
}

/**
 * Events that already have their own email template (Phase 8 reminders). The delivery job
 * leaves their email to the job that created them, which checks the preference itself.
 */
export const OWN_EMAIL_EVENTS: ReadonlySet<string> = new Set([
  "documents.expiring",
  "documents.expiresToday",
  "documents.expired",
  "employees.probationEnding",
]);
