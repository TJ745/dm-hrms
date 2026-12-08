import {
  type Mailer,
  REALTIME_CHANNEL,
  type RealtimeSignal,
  renderEmail,
  EMAIL_TEMPLATES,
  type EmailTemplate,
} from "@dmhr/notifications";
import type { Pool } from "pg";
import { z } from "zod";

const emailPayload = z.object({
  to: z.email(),
  locale: z.enum(["ar", "en"]),
  template: z.enum(EMAIL_TEMPLATES),
  params: z.record(z.string(), z.string().nullable()),
});

/** Params that are secrets once sent: one-time codes and invitation links. */
const SECRET_PARAMS = ["code", "link"];

/**
 * Sends one email. Afterwards its codes and links are removed from the outbox row
 * (ARCHITECTURE §12), and a scrubbed row is never sent again, so retries stay safe.
 * Returns false when there was nothing to send.
 */
export async function handleEmail(pool: Pool, mailer: Mailer, outboxId: string): Promise<boolean> {
  const { rows } = await pool.query<{ payload: unknown }>("SELECT payload FROM outbox_event WHERE id = $1", [outboxId]);
  const raw = rows[0]?.payload as { sentAt?: string } | undefined;
  if (!raw || raw.sentAt) return false;
  const payload = emailPayload.parse(raw);
  await mailer.send(
    renderEmail({
      to: payload.to,
      locale: payload.locale,
      template: payload.template as EmailTemplate,
      params: payload.params,
    }),
  );
  const scrubbed = Object.fromEntries(
    Object.entries(payload.params).map(([k, v]) => [k, SECRET_PARAMS.includes(k) ? null : v]),
  );
  await pool.query("UPDATE outbox_event SET payload = $2::jsonb WHERE id = $1", [
    outboxId,
    JSON.stringify({ ...payload, params: scrubbed, sentAt: new Date().toISOString() }),
  ]);
  return true;
}

const notificationCreated = z.object({ notificationId: z.uuid(), userId: z.uuid(), membershipId: z.uuid() });
const sessionRevoked = z.object({ userId: z.uuid(), tenantId: z.uuid().nullable() });

/** Tells the realtime server something changed. Delivery is best effort: the data is in the database. */
export async function handleRealtime(pool: Pool, outboxId: string): Promise<RealtimeSignal | null> {
  const { rows } = await pool.query<{ type: string; tenant_id: string | null; payload: unknown }>(
    "SELECT type, tenant_id, payload FROM outbox_event WHERE id = $1",
    [outboxId],
  );
  const row = rows[0];
  if (!row) return null;
  let signal: RealtimeSignal;
  if (row.type === "notification.created") {
    const p = notificationCreated.parse(row.payload);
    if (!row.tenant_id) return null;
    const n = await pool.query<{ category: string }>(
      "SELECT category FROM notification WHERE id = $1 AND tenant_id = $2",
      [p.notificationId, row.tenant_id],
    );
    if (!n.rows[0]) return null;
    signal = {
      kind: "notification",
      userId: p.userId,
      tenantId: row.tenant_id,
      notificationId: p.notificationId,
      category: n.rows[0].category,
    };
  } else if (row.type === "session.revoked") {
    const p = sessionRevoked.parse(row.payload);
    signal = { kind: "session_revoked", userId: p.userId, tenantId: p.tenantId };
  } else {
    return null;
  }
  await pool.query("SELECT pg_notify($1, $2)", [REALTIME_CHANNEL, JSON.stringify(signal)]);
  return signal;
}
