import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

export type DbClient = PrismaClient;

export type CreateClientOptions = {
  /** Connection string. Pooled endpoint for the app and platform roles (ARCHITECTURE §10.2). */
  connectionString: string;
  /** Pool size per process. */
  max?: number;
  /** Name shown in pg_stat_activity, useful when debugging Neon connections. */
  applicationName?: string;
};

/**
 * Creates a Prisma client over node-postgres (Prisma 7 driver adapter, ADR-0004).
 * The URL is passed in: packages never read process.env (ARCHITECTURE §4.1).
 * Each app creates its clients once, in its server-only DAL.
 */
export function createClient({ connectionString, max = 10, applicationName = "dmhr" }: CreateClientOptions): DbClient {
  const adapter = new PrismaPg({ connectionString, max, application_name: applicationName });
  return new PrismaClient({ adapter });
}
