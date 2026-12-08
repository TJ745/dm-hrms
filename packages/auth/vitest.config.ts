import { defineConfig } from "vitest/config";

// Unit tests only. Database suites (isolation, RLS, integrity) need a live branch
// and run through the database package's `pnpm spike` runner (CI database job), never in `pnpm test`.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["test/**/*.integration.test.ts"],
    passWithNoTests: true,
  },
});
