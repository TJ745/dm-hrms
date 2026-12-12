import "server-only";
import { type DbClient, withUser } from "@dmhr/database";
import type { PushDeviceInput } from "@dmhr/validation";

/**
 * Phones that receive push notifications (D72, Phase 15). A device belongs to the user, not a
 * workspace: the worker sends each notification to the recipient's active devices. Rows are
 * the user's own (row-level security `own_rows`).
 *
 * The same phone can be signed in by another person later. Each registration is kept per user
 * and token; the worker sends to a token only for the user who registered it most recently, so
 * the previous person's notifications stop reaching the phone.
 */
export async function registerPushDevice(
  db: DbClient,
  userId: string,
  input: PushDeviceInput,
  now = new Date(),
): Promise<{ deviceId: string }> {
  return withUser(db, userId, async (tx) => {
    const row = await tx.pushDevice.upsert({
      where: { userId_expoPushToken: { userId, expoPushToken: input.token } },
      create: {
        userId,
        expoPushToken: input.token,
        platform: input.platform,
        appVersion: input.appVersion ?? null,
        lastSeenAt: now,
      },
      update: { platform: input.platform, appVersion: input.appVersion ?? null, lastSeenAt: now, disabledAt: null },
      select: { id: true },
    });
    return { deviceId: row.id };
  });
}

/** Signing out of the app removes its registration. */
export async function removePushDevice(db: DbClient, userId: string, token: string): Promise<void> {
  await withUser(db, userId, (tx) => tx.pushDevice.deleteMany({ where: { userId, expoPushToken: token } }));
}
