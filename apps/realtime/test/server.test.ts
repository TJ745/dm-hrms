import type { AddressInfo } from "node:net";
import { signTicket, type TicketClaims } from "@dmhr/auth/ticket";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createRealtimeServer, type RealtimeServer } from "../src/server";

const SECRET = "test-secret-test-secret-test-secret-0001";
const T1 = "00000000-0000-7000-8000-00000000a001";
const T2 = "00000000-0000-7000-8000-00000000a002";
const U1 = "00000000-0000-7000-8000-00000000b001";
const U2 = "00000000-0000-7000-8000-00000000b002";

const claims = (userId: string, tenantId: string): TicketClaims => ({
  userId,
  tenantId,
  membershipId: "00000000-0000-7000-8000-00000000c001",
  sessionId: "00000000-0000-7000-8000-00000000d001",
});

let server: RealtimeServer;
let url: string;
const open: Socket[] = [];

beforeAll(async () => {
  server = createRealtimeServer({ allowedOrigin: "http://localhost:3000", ticketSecret: SECRET });
  await new Promise<void>((resolve) => server.http.listen(0, resolve));
  url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
});

afterEach(() => {
  for (const s of open.splice(0)) s.close();
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.io.close(() => resolve()));
});

function client(auth: Record<string, unknown>): Socket {
  const s = connect(url, { transports: ["websocket"], reconnection: false, auth });
  open.push(s);
  return s;
}

async function connected(c: TicketClaims): Promise<Socket> {
  const s = client({ ticket: signTicket(SECRET, c) });
  await new Promise<void>((resolve, reject) => {
    s.on("connect", resolve);
    s.on("connect_error", reject);
  });
  return s;
}

async function refused(auth: Record<string, unknown>): Promise<string> {
  const s = client(auth);
  const error = await new Promise<Error>((resolve) => s.on("connect_error", resolve));
  expect(s.connected).toBe(false);
  return error.message;
}

/** Resolves with what arrived within a short window. */
function collect(s: Socket, event: string, ms = 150): Promise<unknown[]> {
  const got: unknown[] = [];
  s.on(event, (p: unknown) => got.push(p ?? null));
  return new Promise((resolve) => setTimeout(() => resolve(got), ms));
}

describe("realtime server", () => {
  it("answers the health checks", async () => {
    const res = await fetch(`${url}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
    expect((await fetch(`${url}/health/ready`)).status).toBe(200);
  });

  it("refuses a handshake without a valid ticket", async () => {
    expect(await refused({})).toBe("unauthorized");
    expect(await refused({ tenantSlug: "sahm" })).toBe("unauthorized");
    expect(await refused({ ticket: signTicket("another-secret-another-secret-another", claims(U1, T1)) })).toBe(
      "unauthorized",
    );
    expect(await refused({ ticket: signTicket(SECRET, claims(U1, T1), Date.now() - 120_000) })).toBe("unauthorized");
    const [, mac] = signTicket(SECRET, claims(U1, T1)).split(".");
    const forged = Buffer.from(JSON.stringify({ ...claims(U1, T2), exp: 9_999_999_999 })).toString("base64url");
    expect(await refused({ ticket: `${forged}.${mac}` })).toBe("unauthorized");
  });

  it("delivers a notification only to that user in that tenant", async () => {
    const mine = await connected(claims(U1, T1));
    const otherTenant = await connected(claims(U1, T2));
    const otherUser = await connected(claims(U2, T1));
    const [a, b, c] = [
      collect(mine, "notification:new"),
      collect(otherTenant, "notification:new"),
      collect(otherUser, "notification:new"),
    ];
    server.deliver({ kind: "notification", userId: U1, tenantId: T1, notificationId: "n1", category: "approvals" });
    expect(await a).toEqual([{ id: "n1", category: "approvals" }]);
    expect(await b).toEqual([]);
    expect(await c).toEqual([]);
  });

  it("drops the user's sockets in one tenant when that membership is revoked", async () => {
    const t1 = await connected(claims(U1, T1));
    const t2 = await connected(claims(U1, T2));
    const signalled = collect(t1, "session:revoked");
    const dropped = new Promise<string>((resolve) => t1.on("disconnect", resolve));
    server.deliver({ kind: "session_revoked", userId: U1, tenantId: T1 });
    expect(await dropped).toBe("io server disconnect");
    expect(await signalled).toHaveLength(1);
    expect(t2.connected).toBe(true);
  });

  it("drops every socket of the user when their sessions are revoked", async () => {
    const t1 = await connected(claims(U1, T1));
    const t2 = await connected(claims(U1, T2));
    const other = await connected(claims(U2, T1));
    const both = Promise.all([t1, t2].map((s) => new Promise((resolve) => s.on("disconnect", resolve))));
    server.deliver({ kind: "session_revoked", userId: U1, tenantId: null });
    await both;
    await new Promise((r) => setTimeout(r, 50));
    expect(other.connected).toBe(true);
  });

  it("ignores events sent by clients", async () => {
    const s = await connected(claims(U1, T1));
    const otherUser = await connected(claims(U2, T1));
    const got = collect(otherUser, "notification:new");
    s.emit("notification:new", { id: "spoof", category: "x" });
    s.emit("join", "u:" + U2);
    expect(await got).toEqual([]);
    expect(s.connected).toBe(true);
  });
});

describe("readiness", () => {
  it("reports 503 while the database listener is down", async () => {
    const s = createRealtimeServer({
      allowedOrigin: "http://localhost:3000",
      ticketSecret: SECRET,
      ready: () => false,
    });
    await new Promise<void>((resolve) => s.http.listen(0, resolve));
    const port = (s.http.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/health/ready`);
    expect(res.status).toBe(503);
    await new Promise<void>((resolve) => s.io.close(() => resolve()));
  });
});
