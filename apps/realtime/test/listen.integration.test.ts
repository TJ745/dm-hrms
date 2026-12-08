// LISTEN on the app role against the throwaway database that `pnpm test:integration` creates.
import type { RealtimeSignal } from "@dmhr/notifications/realtime";
import { REALTIME_CHANNEL } from "@dmhr/notifications/realtime";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { listen } from "../src/listener";

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};
const platform = new pg.Pool({ connectionString: need("DATABASE_URL_PLATFORM"), max: 1 });

afterAll(async () => {
  await platform.end();
});

async function until(check: () => boolean, ms = 15_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("database listener", () => {
  it("receives the worker's signals on the app role and skips malformed ones", async () => {
    const got: RealtimeSignal[] = [];
    const l = listen(need("DATABASE_URL_APP"), (s) => got.push(s));
    try {
      await until(l.ready);
      const signal: RealtimeSignal = {
        kind: "notification",
        userId: "00000000-0000-7000-8000-00000000b001",
        tenantId: "00000000-0000-7000-8000-00000000a001",
        notificationId: "00000000-0000-7000-8000-00000000e001",
        category: "approvals",
      };
      await platform.query("SELECT pg_notify($1, $2)", [REALTIME_CHANNEL, "not json"]);
      await platform.query("SELECT pg_notify($1, $2)", [REALTIME_CHANNEL, JSON.stringify(signal)]);
      await until(() => got.length > 0);
      expect(got).toEqual([signal]);
    } finally {
      await l.stop();
    }
    expect(l.ready()).toBe(false);
  });
});
