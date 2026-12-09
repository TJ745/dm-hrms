import "server-only";
import { createHash } from "node:crypto";
import { createQrToken } from "@dmhr/attendance";
import { loadEntitlements } from "@dmhr/billing";
import type { DbClient } from "@dmhr/database";
import { openSecret } from "../secrets";
import { platformDb } from "./db";

/**
 * The kiosk display (MODULES G, D49). A paired device has no session: it sends the credential
 * it was given when paired (Phase 7), and the server answers with the station's current QR
 * token. Only the credential's hash is stored; a station that is inactive, at an inactive
 * branch, in a tenant that isn't running, or without the attendance module gets nothing.
 */

const RUNNING = new Set(["trialing", "active", "past_due"]);
const CREDENTIAL = /^dmk_[A-Za-z0-9_-]{20,200}$/;
/** How often "last seen" is written: the token is fetched every few seconds. */
const SEEN_EVERY_MS = 60_000;

export type KioskToken = {
  token: string;
  expiresAt: string;
  rotationSeconds: number;
  stationName: string;
  branchNameAr: string;
  branchNameEn: string;
};

export async function kioskToken(
  credential: string,
  now = new Date(),
  db: DbClient = platformDb(),
): Promise<KioskToken | null> {
  if (!CREDENTIAL.test(credential)) return null;
  const hash = createHash("sha256").update(credential).digest("hex");
  const station = await db.qrStation.findUnique({
    where: { deviceCredentialHash: hash },
    select: {
      id: true,
      tenantId: true,
      name: true,
      secretEnc: true,
      rotationSeconds: true,
      active: true,
      lastSeenAt: true,
      branch: { select: { nameAr: true, nameEn: true, active: true } },
      tenant: { select: { status: true } },
    },
  });
  if (!station || !station.active || !station.branch.active || !RUNNING.has(station.tenant.status)) return null;
  const entitlements = await loadEntitlements(db, station.tenantId);
  if (!entitlements?.features.has("attendance")) return null;

  const secret = openSecret(station.secretEnc, `qr_station:${station.id}:secret`);
  const { token, expiresAt } = createQrToken({ id: station.id, secret, rotationSeconds: station.rotationSeconds }, now);
  if (!station.lastSeenAt || now.getTime() - station.lastSeenAt.getTime() > SEEN_EVERY_MS) {
    // Raw: the platform role may update this one column (Prisma would also set updated_at).
    await db.$executeRaw`UPDATE qr_station SET last_seen_at = ${now} WHERE id = ${station.id}::uuid`;
  }
  return {
    token,
    expiresAt: expiresAt.toISOString(),
    rotationSeconds: station.rotationSeconds,
    stationName: station.name,
    branchNameAr: station.branch.nameAr,
    branchNameEn: station.branch.nameEn,
  };
}
