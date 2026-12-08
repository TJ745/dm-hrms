import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// The root .env serves every app locally; CI writes the same file (see ci.yml).
// `next start` does not run next.config.ts's env loading, so the server gets it from here.
const rootEnv = path.resolve(import.meta.dirname, "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const PORT = 3100;
const isCI = Boolean(process.env.CI);

/**
 * E2E smoke suite (TESTING §8–9): runs against a production build in both
 * Arabic RTL and English LTR. Tests tagged @db need a migrated database.
 */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "node scripts/start-standalone.mjs",
    // APP_URL is this server, so absolute links it builds (the test checkout) come back here.
    env: { PORT: String(PORT), HOSTNAME: "127.0.0.1", APP_URL: `http://127.0.0.1:${PORT}` },
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !isCI,
    timeout: 60_000,
  },
});
