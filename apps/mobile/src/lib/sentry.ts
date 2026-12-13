import * as Sentry from "@sentry/react-native";
import { env } from "./env";

/**
 * Crash and error reports (D16, D89), on only when the build sets EXPO_PUBLIC_SENTRY_DSN.
 * Never personal data: no user, request bodies, headers or console lines. Screens can show
 * salaries and leave reasons, so no screenshots or view hierarchy either.
 */
const dsn = env.sentryDsn;

export function startSentry(): void {
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: env.sentryEnvironment,
    sendDefaultPii: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    tracesSampleRate: 0,
    beforeSend(event) {
      delete event.user;
      delete event.request;
      return event;
    },
    beforeBreadcrumb: (b) => (b.category === "console" ? null : b),
  });
}

/** Wraps the root component so render errors are reported (a no-op wrapper when Sentry is off). */
export function wrapRoot(component: () => React.ReactNode): () => React.ReactNode {
  return dsn ? (Sentry.wrap(component) as () => React.ReactNode) : component;
}
