import { defineConfig } from "vitest/config";

// Unit tests only. *.integration.test.ts need local services (docker compose up)
// and run with `pnpm test:integration`.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["test/**/*.integration.test.ts"],
    passWithNoTests: true,
  },
});
