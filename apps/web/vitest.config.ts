import path from "node:path";
import { defineConfig } from "vitest/config";

// Unit tests only; database suites live in test/integration (vitest.integration.config.ts).
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "test/stubs/server-only.ts"),
    },
  },
  test: {
    include: ["test/unit/**/*.test.ts"],
    passWithNoTests: true,
  },
});
