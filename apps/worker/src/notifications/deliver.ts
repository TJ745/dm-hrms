import { createHash } from "node:crypto";
import type { DbClient } from "@dmhr/database";
import {
  type Mailer,
  OWN_EMAIL_EVENTS,
  type PushSender,
  renderEmail,
  renderNotificationText,
  wants,
} from "@dmhr/notifications";

/**
 * Email and push delivery of an in-app notification (MODULES P; D71, D72). The in-app row is
 * already there; this sends it out on the channels the recipient wants, in their language.
 * One `notification_delivery` row per destination: a destination already sent to is skipped,
 * so a retried job never sends twice (MODULES P AC). A failed email throws, and pg-boss retries.
 */

const RUNNING = ["trialing", "active", "past_due"];
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);

export type DeliveryDeps = { db: DbClient; mailer: Mailer; push: PushSender; appUrl: string };
export type DeliveryResult = { email: "sent" | "skipped" | "already"; push: number };

export async function deliverNotification(deps: DeliveryDeps, notificationId: string): Promise<DeliveryResult> {
  const { db } = deps;
  const n = await db.notification.findFirst({
    where: { id: notificationId },
    select: {
      id: true,
      tenantId: true,
      category: true,
      eventCode: true,
      params: true,
      linkPath: true,
      recipientMembershipId: true,
      createdAt: true,
    },
  });
  const none: DeliveryResult = { email: "skipped", push: 0 };
  if (!n) return none;
  const [member, tenant] = await Promise.all([
    db.tenantMembership.findFirst({
      where: { tenantId: n.tenantId, id: n.recipientMembershipId, status: "active" },
      select: { user: { select: { id: true, email: true, emailVerified: true, locale: true } } },
    }),
    db.tenant.findFirst({ where: { id: n.tenantId }, select: { slug: true, status: true, defaultLocale: true } }),
  ]);
  if (!member || !tenant || !RUNNING.includes(tenant.status)) return none;
  const prefs = await db.notificationPreference.findMany({
    where: { tenantId: n.tenantId, membershipId: n.recipientMembershipId, category: n.category },
    select: { channel: true, enabled: true },
  });
  const choice = (channel: "email" | "push") => prefs.find((p) => p.channel === channel)?.enabled;
  const locale =
    member.user.locale === "ar" || member.user.locale === "en"
      ? member.user.locale
      : tenant.defaultLocale === "en"
        ? "en"
        : "ar";
  const params = (n.params ?? {}) as Record<string, string | number>;
  const text = renderNotificationText(locale, n.eventCode, params);
  const link = `${deps.appUrl.replace(/\/$/, "")}/${tenant.slug}${n.linkPath ?? "/notifications"}`;

  const result: DeliveryResult = { email: "skipped", push: 0 };

  // Email
  if (wants(n.category, "email", choice("email")) && !OWN_EMAIL_EVENTS.has(n.eventCode) && member.user.emailVerified) {
    const destinationHash = hash(member.user.email.toLowerCase());
    const row = await db.notificationDelivery.upsert({
      where: {
        tenantId_notificationId_channel_destinationHash: {
          tenantId: n.tenantId,
          notificationId: n.id,
          channel: "email",
          destinationHash,
        },
      },
      create: { tenantId: n.tenantId, notificationId: n.id, channel: "email", destinationHash },
      update: {},
      select: { id: true, status: true },
    });
    if (row.status === "sent") {
      result.email = "already";
    } else {
      try {
        const sent = await deps.mailer.send(
          renderEmail({ to: member.user.email, locale, template: "notification", params: { text, link } }),
        );
        await db.notificationDelivery.update({
          where: { id: row.id },
          data: {
            status: "sent",
            sentAt: new Date(),
            attempts: { increment: 1 },
            providerRef: sent.messageId,
            lastError: null,
          },
        });
        result.email = "sent";
      } catch (error) {
        await db.notificationDelivery.update({
          where: { id: row.id },
          data: { status: "failed", attempts: { increment: 1 }, lastError: short(error) },
        });
        throw error;
      }
    }
  }

  // Push (devices are registered by the mobile apps, Phase 15)
  if (wants(n.category, "push", choice("push"))) {
    const registered = await db.pushDevice.findMany({
      where: { userId: member.user.id, disabledAt: null },
      select: { id: true, expoPushToken: true },
    });
    // A phone later signed in by someone else is theirs now: send to a token only for the
    // user who registered it most recently (Phase 15).
    const latest = await db.pushDevice.findMany({
      where: { expoPushToken: { in: registered.map((d) => d.expoPushToken) }, disabledAt: null },
      orderBy: [{ lastSeenAt: "desc" }, { id: "desc" }],
      select: { expoPushToken: true, userId: true },
    });
    const owner = new Map<string, string>();
    for (const d of latest) if (!owner.has(d.expoPushToken)) owner.set(d.expoPushToken, d.userId);
    const devices = registered.filter((d) => owner.get(d.expoPushToken) === member.user.id);
    const pending: { rowId: string; deviceId: string; token: string }[] = [];
    for (const d of devices) {
      const row = await db.notificationDelivery.upsert({
        where: {
          tenantId_notificationId_channel_destinationHash: {
            tenantId: n.tenantId,
            notificationId: n.id,
            channel: "push",
            destinationHash: hash(d.expoPushToken),
          },
        },
        create: { tenantId: n.tenantId, notificationId: n.id, channel: "push", destinationHash: hash(d.expoPushToken) },
        update: {},
        select: { id: true, status: true },
      });
      if (row.status === "queued") pending.push({ rowId: row.id, deviceId: d.id, token: d.expoPushToken });
    }
    if (pending.length > 0) {
      const tickets = await deps.push.send(
        pending.map((p) => ({ to: p.token, title: "Dm HR", body: text, data: { url: link } })),
      );
      for (const [i, ticket] of tickets.entries()) {
        const p = pending[i]!;
        if (ticket.status === "ok") {
          await db.notificationDelivery.update({
            where: { id: p.rowId },
            data: { status: "sent", sentAt: new Date(), attempts: { increment: 1 }, providerRef: ticket.id },
          });
          result.push++;
        } else {
          await db.notificationDelivery.update({
            where: { id: p.rowId },
            data: { status: "failed", attempts: { increment: 1 }, lastError: short(ticket.message) },
          });
          if (ticket.details?.error === "DeviceNotRegistered") {
            await db.pushDevice.updateMany({
              where: { id: p.deviceId, disabledAt: null },
              data: { disabledAt: new Date() },
            });
          }
        }
      }
    }
  }
  return result;
}

/**
 * Push receipts (D72): about 15 minutes after sending, Expo says whether each message reached
 * Apple or Google. A device that is no longer registered is disabled; others are recorded.
 */
export async function checkPushReceipts(
  deps: Pick<DeliveryDeps, "db" | "push">,
  now = new Date(),
): Promise<{ checked: number; failed: number }> {
  const { db } = deps;
  const rows = await db.notificationDelivery.findMany({
    where: {
      channel: "push",
      status: "sent",
      receiptAt: null,
      providerRef: { not: null },
      sentAt: { lte: new Date(now.getTime() - 15 * 60_000) },
    },
    orderBy: { sentAt: "asc" },
    take: 1000,
    select: {
      id: true,
      providerRef: true,
      destinationHash: true,
      notification: { select: { recipient: { select: { userId: true } } } },
    },
  });
  if (rows.length === 0) return { checked: 0, failed: 0 };
  const receipts = await deps.push.receipts(rows.map((r) => r.providerRef!));
  let failed = 0;
  for (const r of rows) {
    const receipt = receipts[r.providerRef!];
    if (!receipt) continue; // not ready yet
    if (receipt.status === "ok") {
      await db.notificationDelivery.update({ where: { id: r.id }, data: { receiptAt: now } });
      continue;
    }
    failed++;
    await db.notificationDelivery.update({
      where: { id: r.id },
      data: { receiptAt: now, lastError: short(receipt.message) },
    });
    if (receipt.details?.error === "DeviceNotRegistered") {
      const devices = await db.pushDevice.findMany({
        where: { userId: r.notification.recipient.userId, disabledAt: null },
        select: { id: true, expoPushToken: true },
      });
      const device = devices.find((d) => hash(d.expoPushToken) === r.destinationHash);
      if (device) await db.pushDevice.update({ where: { id: device.id }, data: { disabledAt: now } });
    }
  }
  return { checked: rows.length, failed };
}
