import path from "node:path";
import { loadEnvConfig } from "@next/env";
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

export default withNextIntl(nextConfig);
