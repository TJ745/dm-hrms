import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Billing lifecycle against a real database (TESTING.md §4). Run through `pnpm test:integration`,
// which points DATABASE_URL_* at a throwaway database (set variables win over .env).
const envFile = path.resolve(import.meta.dirname, "../../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ["test/**/*.integration.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
