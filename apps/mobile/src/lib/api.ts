import { currentLocale } from "./i18n";
import { API_URL } from "./config";
import { sessionCookie } from "./auth";

/**
 * The mobile API client (API_AND_SERVER_ACTIONS §5.2). Answers are `{ data }` or `{ error }`
 * with the web's error codes and i18n keys; the app shows the key in the user's language.
 */
export type ApiErrorBody = {
  code: string;
  messageKey: string;
  params?: Record<string, string | number>;
  fieldErrors?: Record<string, string[]>;
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiErrorBody,
  ) {
    super(`${status} ${body.code}`);
    this.name = "ApiError";
  }
}

/** No connection (DESIGN_SYSTEM §7.6: online only; nothing is queued). */
export class OfflineError extends Error {
  constructor() {
    super("offline");
    this.name = "OfflineError";
  }
}

type Listener = (online: boolean) => void;
const listeners = new Set<Listener>();
let online = true;
function setOnline(value: boolean) {
  if (online === value) return;
  online = value;
  for (const l of listeners) l(value);
}
export function onConnectivity(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const isOnline = () => online;

let onUnauthenticated: (() => void) | null = null;
/** The session layer signs out when the server no longer accepts the session. */
export function setUnauthenticatedHandler(fn: (() => void) | null) {
  onUnauthenticated = fn;
}

export type Request = { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown; tenant?: string | null };

/** `/me` → account routes; with `tenant`, `/t/{slug}/…`. */
export async function api<T>(path: string, req: Request = {}): Promise<T> {
  const prefix = req.tenant ? `/t/${encodeURIComponent(req.tenant)}` : "";
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/mobile/v1${prefix}${path}`, {
      method: req.method ?? "GET",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "accept-language": currentLocale(),
        "x-dmhr-client": "mobile",
        cookie: await sessionCookie(),
      },
      body: req.body === undefined ? undefined : JSON.stringify(req.body),
      credentials: "omit",
    });
  } catch {
    setOnline(false);
    throw new OfflineError();
  }
  setOnline(true);
  const json = (await res.json().catch(() => null)) as { data?: T; error?: ApiErrorBody } | null;
  if (res.ok && json && "data" in json) return json.data as T;
  const body = json?.error ?? { code: "INTERNAL", messageKey: "errors.businessRule" };
  if (res.status === 401) onUnauthenticated?.();
  throw new ApiError(res.status, body);
}

/** The i18n key to show for any error. */
export function errorKey(error: unknown): string {
  if (error instanceof ApiError) return error.body.messageKey;
  if (error instanceof OfflineError) return "mobile.offline.title";
  return "errors.businessRule";
}
