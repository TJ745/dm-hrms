import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

// DAL integration suites (TESTING.md §4): isolation, permission matrix, escalation, sessions,
// invitations and the workflow engine with persistence. They run against the throwaway
// database that `pnpm test:integration` creates (variables already set win over .env).
const envFile = path.resolve(import.meta.dirname, "../../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      // DAL modules are server-only; under Node tests the guard has nothing to guard.
      "server-only": path.resolve(import.meta.dirname, "test/stubs/server-only.ts"),
    },
  },
  test: {
    include: ["test/integration/**/*.integration.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // Suites create their own tenants, but share one connection budget on the Neon branch.
    fileParallelism: false,
  },
});
