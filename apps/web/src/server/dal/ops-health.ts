import "server-only";
import { timingSafeEqual } from "node:crypto";
import { serverEnv } from "@/env";
import { readOpsCounters } from "../platform/ops";

/**
 * Background-work health for uptime checks (D89): the outbox the worker relays, the job queues
 * and the dead letters. Counts only, no tenant data. The worker grants the platform role these
 * pg-boss queue counters at startup.
 */
export const OPS_LIMITS = {
  /** An event waiting longer than this means the relay or the worker is stuck. */
  outboxLagSeconds: 300,
  /** Jobs ready to run but not picked up, across queues. */
  readyBacklog: 1_000,
  /** The oldest ready job of any queue. */
  readyOldestSeconds: 900,
} as const;

export type OpsHealth = {
  status: "ok" | "degraded";
  problems: string[];
  outbox: { pending: number; oldestSeconds: number };
  queues: { ready: number; active: number; failed: number; oldestReadySeconds: number } | null;
  deadLetters: number | null;
};

/** Bearer token, or ?key= for monitors that can't send headers. Constant-time comparison. */
export function opsAuthorized(request: Request): boolean {
  const expected = serverEnv().OPS_HEALTH_TOKEN;
  if (!expected) return false;
  const header = request.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : (new URL(request.url).searchParams.get("key") ?? "");
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function opsHealth(): Promise<OpsHealth> {
  const { outbox, queues, deadLetters } = await readOpsCounters();
  const result: OpsHealth = {
    status: "ok",
    problems: [],
    outbox: { pending: Number(outbox?.pending ?? 0), oldestSeconds: Math.round(outbox?.oldest ?? 0) },
    queues,
    deadLetters,
  };
  if (result.outbox.oldestSeconds > OPS_LIMITS.outboxLagSeconds) result.problems.push("outbox_lag");
  if (!queues) result.problems.push("queues_unreadable");
  else {
    if (queues.ready > OPS_LIMITS.readyBacklog) result.problems.push("queue_backlog");
    if (queues.oldestReadySeconds > OPS_LIMITS.readyOldestSeconds) result.problems.push("queue_stalled");
  }
  if (deadLetters) result.problems.push("dead_letters");
  if (result.problems.length) result.status = "degraded";
  return result;
}
