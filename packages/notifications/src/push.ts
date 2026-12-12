/**
 * Mobile push through the Expo Push Service (ARCHITECTURE §12; D16, D72), over its HTTP API
 * with `fetch`: no SDK. Sending returns a ticket per message; receipts, fetched later, say
 * whether Apple or Google accepted it. `DeviceNotRegistered` means the app was removed.
 */
export type PushMessage = { to: string; title: string; body: string; data?: Record<string, string> };

export type PushTicket =
  { status: "ok"; id: string } | { status: "error"; message: string; details?: { error?: string } };

export type PushReceipt = { status: "ok" } | { status: "error"; message: string; details?: { error?: string } };

export type PushSender = {
  send(messages: readonly PushMessage[]): Promise<PushTicket[]>;
  receipts(ids: readonly string[]): Promise<Record<string, PushReceipt>>;
};

export type ExpoConfig = {
  /** Default: Expo's production endpoint. Tests point it at a local stand-in. */
  baseUrl?: string;
  /** Optional Expo access token (enhanced push security). */
  accessToken?: string;
  fetch?: typeof fetch;
};

const EXPO = "https://exp.host/--/api/v2/push";
/** Expo accepts at most 100 messages and 1,000 receipt IDs per request. */
const SEND_BATCH = 100;
const RECEIPT_BATCH = 1000;

export function createExpoPush(config: ExpoConfig = {}): PushSender {
  const base = (config.baseUrl ?? EXPO).replace(/\/$/, "");
  const doFetch = config.fetch ?? fetch;
  const post = async (path: string, body: unknown): Promise<unknown> => {
    const response = await doFetch(`${base}/${path}`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...(config.accessToken ? { authorization: `Bearer ${config.accessToken}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Expo push ${path} failed with HTTP ${response.status}`);
    return response.json();
  };
  return {
    async send(messages) {
      const tickets: PushTicket[] = [];
      for (let i = 0; i < messages.length; i += SEND_BATCH) {
        const batch = messages.slice(i, i + SEND_BATCH).map((m) => ({ ...m, sound: "default" }));
        const json = (await post("send", batch)) as { data?: PushTicket[] };
        if (!Array.isArray(json.data) || json.data.length !== batch.length) {
          throw new Error("Expo push send returned an unexpected response");
        }
        tickets.push(...json.data);
      }
      return tickets;
    },
    async receipts(ids) {
      const out: Record<string, PushReceipt> = {};
      for (let i = 0; i < ids.length; i += RECEIPT_BATCH) {
        const json = (await post("getReceipts", { ids: ids.slice(i, i + RECEIPT_BATCH) })) as {
          data?: Record<string, PushReceipt>;
        };
        Object.assign(out, json.data ?? {});
      }
      return out;
    },
  };
}
