import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Runs against the local services in docker-compose.yml, configured by the repo-root .env.
const envFile = path.resolve(import.meta.dirname, "../../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ["test/**/*.integration.test.ts"],
    testTimeout: 30_000,
  },
});
