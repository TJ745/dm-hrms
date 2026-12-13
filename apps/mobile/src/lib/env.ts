import Constants from "expo-constants";
import { z } from "zod";

/**
 * The app's settings (ARCHITECTURE §4.1: read and checked in one place). `EXPO_PUBLIC_API_URL`
 * is set per EAS build environment (SETUP.md); app.json `extra.apiUrl` is the fallback, and
 * development falls back to the local web app.
 */
const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string };

const schema = z.object({
  apiUrl: z.url({ protocol: /^https?$/ }),
  /** Sentry (D89), set per EAS build environment; unset means off. */
  sentryDsn: z.url().optional(),
  sentryEnvironment: z.string().default("development"),
});

export const env = schema.parse({
  // Expo inlines EXPO_PUBLIC_ variables at build time only when written out in full.
  apiUrl: process.env.EXPO_PUBLIC_API_URL ?? extra.apiUrl ?? "http://localhost:3000",
  sentryDsn: process.env.EXPO_PUBLIC_SENTRY_DSN || undefined,
  sentryEnvironment: process.env.EXPO_PUBLIC_SENTRY_ENVIRONMENT || undefined,
});
