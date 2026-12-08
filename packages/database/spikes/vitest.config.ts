import { defineConfig } from "vitest/config";

export default defineConfig({
  // Resolve "include" from this folder, whatever directory the runner starts in.
  root: import.meta.dirname,
  test: {
    include: ["spikes.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
