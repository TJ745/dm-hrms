import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Integration tests use the developer's Neon branch from the repo-root .env (CI provides real variables).
const envFile = path.resolve(import.meta.dirname, "../../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ["test/**/*.integration.test.ts"],
    testTimeout: 30_000,
  },
});
