import * as Sentry from "@sentry/node";

// Structured JSON logs to stdout (ARCHITECTURE §15). Never log personal data.
// Errors also go to Sentry when it is on (D89).
type Level = "debug" | "info" | "warn" | "error";

let sentry = false;

/** Error tracking (D89): no user, request or message payloads, only the error. */
export function startSentry(dsn: string | undefined, environment: string): void {
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment,
    tracesSampleRate: 0,
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    beforeSend(event) {
      delete event.user;
      delete event.request;
      return event;
    },
    beforeBreadcrumb: (b) => (b.category === "console" ? null : b),
  });
  sentry = true;
}

export function log(level: Level, msg: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ time: new Date().toISOString(), level, service: "realtime", msg, ...fields });
  if (level === "error" && sentry) Sentry.captureMessage(msg, { level: "error", extra: fields });
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}
