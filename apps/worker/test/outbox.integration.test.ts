// Outbox relay and handlers (ADR-0007, ADR-0008) against the throwaway database that
// `pnpm test:integration` creates. The platform role does the work, as in production.
import { randomUUID } from "node:crypto";
import { fromTransport, parseRealtimeSignal, REALTIME_CHANNEL } from "@dmhr/notifications";
import { createTransport } from "nodemailer";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleEmail, handleRealtime } from "../src/outbox/handlers";
import { relayBatch } from "../src/outbox/relay";
import { QUEUES } from "../src/queues";

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};
const owner = new pg.Pool({ connectionString: need("DATABASE_URL_OWNER"), max: 2 });
const platform = new pg.Pool({ connectionString: need("DATABASE_URL_PLATFORM"), max: 2 });

async function insertEvent(type: string, payload: unknown, tenantId: string | null = null): Promise<string> {
  // The app role may only insert (no RETURNING without a SELECT policy), so the ID is ours.
  const id = randomUUID();
  await owner.query("INSERT INTO outbox_event (id, tenant_id, type, payload) VALUES ($1, $2, $3, $4::jsonb)", [
    id,
    tenantId,
    type,
    JSON.stringify(payload),
  ]);
  return id;
}

/** Relays until our event has gone (other suites' events may be in the outbox too). */
async function relayAll(): Promise<{ queue: string; outboxId: string }[]> {
  const sent: { queue: string; outboxId: string }[] = [];
  while ((await relayBatch(platform, async (queue, outboxId) => void sent.push({ queue, outboxId }), 500)) > 0) {
    // keep going
  }
  return sent;
}

beforeAll(async () => {
  await relayAll(); // start from an empty outbox
});

afterAll(async () => {
  await owner.end();
  await platform.end();
});

describe("outbox relay", () => {
  it("routes each event once, by type, carrying only its ID", async () => {
    const email = await insertEvent("email.send", {
      to: "x@example.com",
      locale: "en",
      template: "verify_email",
      params: { code: "111111" },
    });
    const revoked = await insertEvent("session.revoked", {
      userId: "00000000-0000-7000-8000-000000000001",
      tenantId: null,
    });
    const sent = await relayAll();
    expect(sent).toContainEqual({ queue: QUEUES.email, outboxId: email });
    expect(sent).toContainEqual({ queue: QUEUES.realtime, outboxId: revoked });
    expect(await relayAll()).toEqual([]);
  });

  it("parks unknown event types instead of dropping them", async () => {
    const id = await insertEvent("something.new", {});
    expect((await relayAll()).map((s) => s.outboxId)).not.toContain(id);
    const { rows } = await platform.query(
      "SELECT processed_at, last_error, available_at > now() AS later FROM outbox_event WHERE id = $1",
      [id],
    );
    expect(rows[0]).toMatchObject({ processed_at: null, later: true });
    expect(rows[0].last_error).toMatch(/no handler/);
  });

  it("rolls back when a queue refuses, so the event is relayed later", async () => {
    const id = await insertEvent("session.revoked", { userId: "00000000-0000-7000-8000-000000000002", tenantId: null });
    await expect(relayBatch(platform, async () => Promise.reject(new Error("queue down")))).rejects.toThrow(
      "queue down",
    );
    expect((await relayAll()).map((s) => s.outboxId)).toContain(id);
  });
});

describe("email handler", () => {
  it("sends once, then removes the code from the outbox", async () => {
    const outbox: { subject: string; text: string }[] = [];
    const transport = createTransport({ jsonTransport: true });
    const mailer = fromTransport(transport, "Dm HR <no-reply@example.com>");
    const spy = { send: async (m: Parameters<typeof mailer.send>[0]) => (outbox.push(m), mailer.send(m)) };
    const id = await insertEvent("email.send", {
      to: "y@example.com",
      locale: "ar",
      template: "reset_password",
      params: { code: "654321" },
    });

    expect(await handleEmail(platform, spy, id)).toBe(true);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.text).toContain("654321");

    const { rows } = await platform.query<{ payload: { params: { code: string | null }; sentAt: string } }>(
      "SELECT payload FROM outbox_event WHERE id = $1",
      [id],
    );
    expect(rows[0]!.payload.params.code).toBeNull();
    expect(rows[0]!.payload.sentAt).toBeTruthy();
    expect(JSON.stringify(rows[0]!.payload)).not.toContain("654321");

    // A retry after success sends nothing.
    expect(await handleEmail(platform, spy, id)).toBe(false);
    expect(outbox).toHaveLength(1);
  });
});

describe("realtime handler", () => {
  it("publishes session revocations on the realtime channel", async () => {
    // LISTEN needs a direct connection (Neon's pooler doesn't keep sessions).
    const listener = new pg.Client({ connectionString: need("DATABASE_URL_OWNER").replace("-pooler.", ".") });
    await listener.connect();
    const received = new Promise<string>((resolve) => listener.on("notification", (n) => resolve(n.payload ?? "")));
    await listener.query(`LISTEN ${REALTIME_CHANNEL}`);
    try {
      const userId = "00000000-0000-7000-8000-0000000000aa";
      const id = await insertEvent("session.revoked", { userId, tenantId: null });
      expect(await handleRealtime(platform, id)).toEqual({ kind: "session_revoked", userId, tenantId: null });
      expect(parseRealtimeSignal(await received)).toEqual({ kind: "session_revoked", userId, tenantId: null });
    } finally {
      await listener.end();
    }
  });
});
