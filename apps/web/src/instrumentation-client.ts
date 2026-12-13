import * as Sentry from "@sentry/nextjs";
import { sentryPrivacy } from "./sentry-options";

// Browser errors (D89). The DSN comes from the page (root layout), so one image serves every
// environment; no meta tag means Sentry is off.
const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content;
const dsn = meta("sentry-dsn");
if (dsn) {
  Sentry.init({
    dsn,
    environment: meta("sentry-environment"),
    tunnel: "/api/monitoring",
    ...sentryPrivacy,
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
