"use server";

import "server-only";
import { markNotificationsReadInput, notificationPreferenceInput, uuid } from "@dmhr/validation";
import { redirect } from "next/navigation";
import { z } from "zod";
import { setMyPreference } from "@/server/dal/notification-preferences";
import { markNotificationsRead, openNotification } from "@/server/dal/notifications";
import { appDb } from "@/server/db";
import { tenantAction } from "@/server/tenant-action";

export async function markAllReadAction(slug: string) {
  return tenantAction(
    slug,
    markNotificationsReadInput,
    { all: true },
    (ctx, d) => markNotificationsRead(appDb(), ctx, d),
    "",
  );
}

/** Marks one notification read and follows its link (inside this workspace only). */
export async function openNotificationAction(slug: string, id: string): Promise<void> {
  const result = await tenantAction(
    slug,
    z.object({ id: uuid }),
    { id },
    (ctx, d) => openNotification(appDb(), ctx, d.id),
    "",
  );
  // A link that no longer resolves falls back to the list, which shows what's there.
  redirect(`/${slug}${result.ok && result.data ? result.data : "/notifications"}`);
}

/** One email or push preference (Phase 14, D71). Saved as the member toggles it. */
export async function setPreferenceAction(slug: string, category: string, channel: string, enabled: boolean) {
  return tenantAction(
    slug,
    notificationPreferenceInput,
    { category, channel, enabled },
    (ctx, d) => setMyPreference(appDb(), ctx, d),
    "/notifications/preferences",
  );
}
