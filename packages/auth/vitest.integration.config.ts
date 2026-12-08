import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

// BetterAuth against Postgres. Run through `pnpm test:integration` (throwaway database).
const envFile = path.resolve(import.meta.dirname, "../../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ["test/**/*.integration.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
