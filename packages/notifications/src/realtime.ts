/**
 * What the worker publishes to the realtime server over Postgres NOTIFY (ADR-0008). IDs and
 * categories only: no names, amounts or other personal data (API_AND_SERVER_ACTIONS §6).
 */
export const REALTIME_CHANNEL = "dmhr_realtime";

export type RealtimeSignal =
  | { kind: "notification"; userId: string; tenantId: string; notificationId: string; category: string }
  | { kind: "session_revoked"; userId: string; tenantId: string | null };

export function parseRealtimeSignal(raw: string): RealtimeSignal | null {
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (typeof v.userId !== "string") return null;
    if (v.kind === "notification" && typeof v.tenantId === "string" && typeof v.notificationId === "string") {
      return {
        kind: "notification",
        userId: v.userId,
        tenantId: v.tenantId,
        notificationId: v.notificationId,
        category: typeof v.category === "string" ? v.category : "general",
      };
    }
    if (v.kind === "session_revoked") {
      return {
        kind: "session_revoked",
        userId: v.userId,
        tenantId: typeof v.tenantId === "string" ? v.tenantId : null,
      };
    }
    return null;
  } catch {
    return null;
  }
}
