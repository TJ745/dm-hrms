import { defineConfig } from "prisma/config";

// Phase 4 spikes 1–3 (ARCHITECTURE §18): a throwaway database, dmhr_spike, created and dropped by spikes/run.ts.
const url = process.env.SPIKE_DATABASE_URL_OWNER;

export default defineConfig({
  schema: "prisma",
  migrations: { path: "prisma/migrations" },
  ...(url ? { datasource: { url } } : {}),
});
