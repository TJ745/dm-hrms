import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Realtime tickets (ADR-0008, Phase 5). The web app resolves the session and membership the
 * usual way, then signs a short-lived ticket naming them; the realtime server only verifies
 * the signature. The ticket goes in the Socket.IO handshake, never in a URL.
 */
export type TicketClaims = { userId: string; tenantId: string; membershipId: string; sessionId: string };

export const TICKET_TTL_SECONDS = 60;

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const sign = (secret: string, body: string) =>
  createHmac("sha256", secret).update(`dmhr-rt.${body}`).digest("base64url");

export function signTicket(secret: string, claims: TicketClaims, now = Date.now()): string {
  const body = b64(JSON.stringify({ ...claims, exp: Math.floor(now / 1000) + TICKET_TTL_SECONDS }));
  return `${body}.${sign(secret, body)}`;
}

/** The claims, or null when the ticket is malformed, forged or expired. */
export function verifyTicket(secret: string, ticket: unknown, now = Date.now()): TicketClaims | null {
  if (typeof ticket !== "string" || ticket.length > 2000) return null;
  const [body, mac, extra] = ticket.split(".");
  if (!body || !mac || extra !== undefined) return null;
  const expected = Buffer.from(sign(secret, body));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    if (typeof c.exp !== "number" || c.exp * 1000 < now) return null;
    const { userId, tenantId, membershipId, sessionId } = c;
    if ([userId, tenantId, membershipId, sessionId].some((v) => typeof v !== "string")) return null;
    return { userId, tenantId, membershipId, sessionId } as TicketClaims;
  } catch {
    return null;
  }
}
