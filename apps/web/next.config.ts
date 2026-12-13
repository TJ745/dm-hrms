import path from "node:path";
import { loadEnvConfig } from "@next/env";
import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const repoRoot = path.resolve(import.meta.dirname, "../..");

// One .env at the repo root serves every app (see .env.example). Next has already loaded
// apps/web's own env files (there are none) by now, and @next/env returns that cached result
// unless told to reload, so without forceReload `next dev` never sees the root .env.
loadEnvConfig(repoRoot, process.env.NODE_ENV !== "production", console, true);

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  cacheComponents: true,
  // forbidden() for suspended or deactivated memberships (ARCHITECTURE §5.2).
  experimental: { authInterrupts: true },
  partialPrefetching: true,
  reactCompiler: true,
  // Self-contained server output for the Docker image (D10, ARCHITECTURE §3).
  // Roots are pinned to the monorepo so the layout is always
  // .next/standalone/apps/web/server.js, whatever surrounds the checkout.
  output: "standalone",
  outputFileTracingRoot: repoRoot,
  poweredByHeader: false,
  // The proxy sets the full header set (CSP with nonce) on pages; /api (auth, the mobile API,
  // health) skips the proxy, so its responses get the headers that apply to JSON here.
  // Phase 17 security review.
  async headers() {
    const api = [
      { key: "x-content-type-options", value: "nosniff" },
      { key: "referrer-policy", value: "strict-origin-when-cross-origin" },
      { key: "x-frame-options", value: "DENY" },
      { key: "content-security-policy", value: "default-src 'none'; frame-ancestors 'none'" },
    ];
    if (process.env.NODE_ENV === "production")
      api.push({ key: "strict-transport-security", value: "max-age=63072000; includeSubDomains; preload" });
    return [{ source: "/api/:path*", headers: api }];
  },
  turbopack: {
    root: repoRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

// Source maps go to Sentry at build time only when SENTRY_AUTH_TOKEN is set (the release
// build, D89); without it the build is unchanged. Maps are deleted after upload, never served.
export default withSentryConfig(withNextIntl(nextConfig), {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sentryUrl: process.env.SENTRY_URL,
  silent: !process.env.CI,
  telemetry: false,
  widenClientFileUpload: true,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN, deleteSourcemapsAfterUpload: true },
});
