import "server-only";
import { platformDb } from "./db";

type Queues = { ready: number; active: number; failed: number; oldestReadySeconds: number };

/**
 * The counters behind /api/health/ops (D89), across tenants on the platform role: the pending
 * outbox and pg-boss's per-queue counters (the worker grants those columns only). No tenant data.
 */
export async function readOpsCounters(): Promise<{
  outbox: { pending: bigint; oldest: number | null } | undefined;
  queues: Queues | null;
  deadLetters: number | null;
}> {
  const db = platformDb();
  const [outbox] = await db.$queryRaw<{ pending: bigint; oldest: number | null }[]>`
    SELECT count(*) AS pending,
           EXTRACT(EPOCH FROM now() - min(available_at))::float8 AS oldest
      FROM outbox_event
     WHERE processed_at IS NULL AND available_at <= now()`;
  let queues: Queues | null = null;
  let deadLetters: number | null = null;
  try {
    const rows = await db.$queryRaw<
      { name: string; queued: number; ready: number; active: number; failed: number; oldest: number | null }[]
    >`SELECT name, queued_count AS queued, ready_count AS ready, active_count AS active,
             failed_count AS failed, ready_oldest_seconds AS oldest
        FROM pgboss.queue`;
    const work = rows.filter((r) => r.name !== "system.dead-letter");
    queues = {
      ready: work.reduce((n, r) => n + r.ready, 0),
      active: work.reduce((n, r) => n + r.active, 0),
      failed: work.reduce((n, r) => n + r.failed, 0),
      oldestReadySeconds: Math.max(0, ...work.map((r) => r.oldest ?? 0)),
    };
    deadLetters = rows.find((r) => r.name === "system.dead-letter")?.queued ?? 0;
  } catch {
    // Not granted yet (the worker hasn't started against this database): reported below.
  }
  return { outbox, queues, deadLetters };
}
