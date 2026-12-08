"use server";

import "server-only";
import { signTicket } from "@dmhr/auth/ticket";
import { serverEnv } from "@/env";
import { appDb } from "@/server/db";
import { consume } from "@/server/rate-limit";
import { DomainError } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/**
 * A 60-second ticket for the realtime handshake (ADR-0008). The session and membership are
 * resolved here, the normal way; the realtime server only checks the signature.
 */
export async function realtimeTicket(slug: string): Promise<{ ticket: string } | null> {
  try {
    const ctx = await actionContext(slug);
    await consume(appDb(), "realtimeTicketPerUser", ctx.userId);
    return {
      ticket: signTicket(serverEnv().REALTIME_TICKET_SECRET, {
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        membershipId: ctx.membershipId,
        sessionId: ctx.sessionId,
      }),
    };
  } catch (error) {
    if (error instanceof DomainError) return null;
    throw error;
  }
}
