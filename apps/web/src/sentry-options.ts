import type { ErrorEvent, EventHint } from "@sentry/nextjs";

/**
 * Error tracking without personal data (D16, D89). Sentry gets the error, the stack and the
 * route; never the user, cookies, headers, bodies or query strings, which can carry names,
 * IDs, salaries or tokens. Shared by the browser and the server.
 */
export const sentryPrivacy = {
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
  },
  // Errors only: no performance tracing or session replay in v1.
  tracesSampleRate: 0,
  beforeSend(event: ErrorEvent, _hint: EventHint): ErrorEvent | null {
    return scrubEvent(event);
  },
  beforeBreadcrumb(breadcrumb: { category?: string }) {
    // Console lines and form input can quote what was on screen.
    return breadcrumb.category === "console" || breadcrumb.category === "ui.input" ? null : breadcrumb;
  },
};

export function scrubEvent<T extends ErrorEvent>(event: T): T {
  delete event.user;
  if (event.request) {
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.data;
    delete event.request.query_string;
    if (event.request.url) event.request.url = event.request.url.split("?")[0];
  }
  return event;
}
