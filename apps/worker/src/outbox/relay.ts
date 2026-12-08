import type { Pool } from "pg";
import { OUTBOX_ROUTES } from "../queues";

export type Dispatch = (queue: string, outboxId: string) => Promise<void>;

/**
 * Moves due outbox events into their queues (ADR-0007). Rows are locked with SKIP LOCKED, so
 * several workers can relay at once without taking the same event. A job carries only the
 * outbox ID: codes, links and addresses stay in the database, where they can be scrubbed.
 * The job ID is the outbox ID, so relaying an event twice can't queue it twice.
 */
export async function relayBatch(pool: Pool, dispatch: Dispatch, limit = 50): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: string; type: string }>(
      `SELECT id, type FROM outbox_event
        WHERE processed_at IS NULL AND available_at <= now()
        ORDER BY available_at, id
        LIMIT $1
        FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    const relayed: string[] = [];
    const unknown: string[] = [];
    for (const row of rows) {
      const queue = OUTBOX_ROUTES[row.type];
      if (!queue) {
        unknown.push(row.id);
        continue;
      }
      await dispatch(queue, row.id);
      relayed.push(row.id);
    }
    if (relayed.length > 0) {
      await client.query(
        "UPDATE outbox_event SET processed_at = now(), attempts = attempts + 1 WHERE id = ANY($1::uuid[])",
        [relayed],
      );
    }
    if (unknown.length > 0) {
      // Parked, not dropped: a deploy that adds the handler picks them up.
      await client.query(
        `UPDATE outbox_event SET attempts = attempts + 1, last_error = 'no handler for this event type',
                available_at = now() + interval '1 hour'
          WHERE id = ANY($1::uuid[])`,
        [unknown],
      );
    }
    await client.query("COMMIT");
    return relayed.length;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
