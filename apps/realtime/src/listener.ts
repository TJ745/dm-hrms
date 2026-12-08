import { parseRealtimeSignal, REALTIME_CHANNEL, type RealtimeSignal } from "@dmhr/notifications/realtime";
import pg from "pg";
import { log } from "./log";

/**
 * LISTEN needs a session that stays open, which a transaction-mode pooler can't give. Neon names
 * its pooled host `<endpoint>-pooler.<region>…`; the direct host is the same name without it.
 */
export function directUrl(url: string): string {
  const u = new URL(url);
  u.hostname = u.hostname.replace(/-pooler(?=\.)/, "");
  return u.toString();
}

export type Listener = { ready: () => boolean; stop: () => Promise<void> };

/**
 * Listens for worker signals (ADR-0008) and reconnects with backoff when the connection drops.
 * A signal missed while disconnected isn't lost: everything delivered is also stored, and
 * clients refetch when they reconnect.
 */
export function listen(url: string, onSignal: (signal: RealtimeSignal) => void): Listener {
  let client: pg.Client | null = null;
  let connected = false;
  let stopped = false;
  let delay = 1_000;
  let timer: NodeJS.Timeout | null = null;

  const retry = () => {
    connected = false;
    if (stopped || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void connect();
    }, delay);
    delay = Math.min(delay * 2, 30_000);
  };

  const connect = async () => {
    const c = new pg.Client({ connectionString: directUrl(url), keepAlive: true });
    client = c;
    c.on("error", (err) => {
      log("warn", "listener connection error", { error: err.message });
      void c.end().catch(() => undefined);
      retry();
    });
    c.on("notification", (msg) => {
      if (msg.channel !== REALTIME_CHANNEL || !msg.payload) return;
      const signal = parseRealtimeSignal(msg.payload);
      if (signal) onSignal(signal);
      else log("warn", "ignored malformed realtime signal");
    });
    try {
      await c.connect();
      await c.query(`LISTEN ${REALTIME_CHANNEL}`);
      if (stopped) {
        await c.end();
        return;
      }
      connected = true;
      delay = 1_000;
      log("info", "listening", { channel: REALTIME_CHANNEL });
    } catch (err) {
      log("warn", "listener could not connect", { error: (err as Error).message });
      void c.end().catch(() => undefined);
      retry();
    }
  };

  void connect();

  return {
    ready: () => connected,
    stop: async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      connected = false;
      await client?.end().catch(() => undefined);
    },
  };
}
