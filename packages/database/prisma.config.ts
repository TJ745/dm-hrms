import path from "node:path";
import { config as loadEnv } from "dotenv";
import { defineConfig } from "prisma/config";

// Prisma 7 does not load .env files itself (ADR-0004). Existing variables (CI) win.
loadEnv({ path: path.resolve(import.meta.dirname, "../../.env"), quiet: true });

// The CLI (migrate, studio) uses the owner role over the DIRECT connection (ARCHITECTURE §10.2).
// `prisma generate` needs no database, so the URL is optional here.
const url = process.env.DATABASE_URL_OWNER;

export default defineConfig({
  schema: "prisma",
  migrations: { path: "prisma/migrations" },
  ...(url ? { datasource: { url } } : {}),
});
