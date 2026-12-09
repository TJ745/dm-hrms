import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Kiosk QR tokens (CALCULATIONS §4.2, D49). A kiosk shows a token that changes every
 * `rotationSeconds`; the employee's phone scans it and sends it with the check-in. The token
 * is signed with the station's secret, so only the server can make one:
 *
 *   dmq1.<stationId>.<window>.<signature>
 *
 * `window` counts rotation periods since the Unix epoch. A token is accepted in its own window
 * and the one after it (a scan just before the code changes still counts), never before or
 * later. Each employee may use a window once per station (`qr_token_use`), so a photo of the
 * code can't be replayed.
 */

export const QR_TOKEN_PREFIX = "dmq1";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SIGNATURE_BYTES = 16;

export type QrTokenParts = { stationId: string; window: number; signature: string };

export type QrVerifyResult =
  | { ok: true; stationId: string; window: number; windowStart: Date }
  | { ok: false; reason: "malformed" | "signature" | "expired" };

function windowOf(now: Date, rotationSeconds: number): number {
  return Math.floor(now.getTime() / 1000 / rotationSeconds);
}

function sign(secret: string, stationId: string, window: number): string {
  return createHmac("sha256", secret)
    .update(`${QR_TOKEN_PREFIX}.${stationId}.${window}`)
    .digest()
    .subarray(0, SIGNATURE_BYTES)
    .toString("base64url");
}

/** The token a station shows at `now`, and when it stops being the current one. */
export function createQrToken(
  station: { id: string; secret: string; rotationSeconds: number },
  now: Date,
): { token: string; window: number; expiresAt: Date } {
  const window = windowOf(now, station.rotationSeconds);
  return {
    token: `${QR_TOKEN_PREFIX}.${station.id}.${window}.${sign(station.secret, station.id, window)}`,
    window,
    expiresAt: new Date((window + 1) * station.rotationSeconds * 1000),
  };
}

/** Splits a scanned token, so the caller can load its station. Null when it isn't one. */
export function parseQrToken(token: string): QrTokenParts | null {
  if (token.length > 200) return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== QR_TOKEN_PREFIX) return null;
  const [, stationId, windowText, signature] = parts as [string, string, string, string];
  if (!UUID.test(stationId) || !/^\d{1,12}$/.test(windowText) || !/^[A-Za-z0-9_-]{22}$/.test(signature)) return null;
  return { stationId, window: Number(windowText), signature };
}

/** Checks a scanned token against its station's secret at server time `now`. */
export function verifyQrToken(
  token: string,
  station: { id: string; secret: string; rotationSeconds: number },
  now: Date,
): QrVerifyResult {
  const parts = parseQrToken(token);
  if (!parts || parts.stationId !== station.id) return { ok: false, reason: "malformed" };
  const expected = Buffer.from(sign(station.secret, station.id, parts.window));
  const given = Buffer.from(parts.signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "signature" };
  const current = windowOf(now, station.rotationSeconds);
  if (parts.window !== current && parts.window !== current - 1) return { ok: false, reason: "expired" };
  return {
    ok: true,
    stationId: station.id,
    window: parts.window,
    windowStart: new Date(parts.window * station.rotationSeconds * 1000),
  };
}
