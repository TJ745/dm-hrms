import type { AddressInfo } from "node:net";
import { io as connect } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRealtimeServer, type RealtimeServer } from "../src/server";

let server: RealtimeServer;
let url: string;

beforeAll(async () => {
  server = createRealtimeServer("http://localhost:3000");
  await new Promise<void>((resolve) => server.http.listen(0, resolve));
  url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.io.close(() => resolve()));
});

describe("realtime server", () => {
  it("answers the health check", async () => {
    const res = await fetch(`${url}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("refuses every handshake until session checks exist (Phase 5)", async () => {
    const client = connect(url, { transports: ["websocket"], reconnection: false, auth: { tenantSlug: "sahm" } });
    const error = await new Promise<Error>((resolve) => client.on("connect_error", resolve));
    expect(error.message).toBe("unauthorized");
    expect(client.connected).toBe(false);
    client.close();
  });
});
