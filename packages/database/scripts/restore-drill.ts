// Restore drill (D86, DEPLOYMENT.md §8). Usage:
//   pnpm --filter @dmhr/database restore-drill [--at <ISO time>] [--keep]
//
// Neon keeps the write-ahead log for the project's restore window, so a restore is a new
// branch at a past moment. This script:
//   1. creates a branch of the production branch at --at (default: one hour ago), with a
//      read-only compute, through the Neon API;
//   2. connects to it with the production roles (a branch keeps the parent's roles and
//      passwords) and checks the schema and the platform tables are there and readable;
//   3. prints a report to paste into the drill log, and deletes the branch (unless --keep).
// It never writes to production. A real restore follows DEPLOYMENT.md §8.
//
// Environment: NEON_API_KEY, NEON_PROJECT_ID, optional NEON_PARENT_BRANCH_ID (default: the
// project's default branch), DATABASE_URL_OWNER and DATABASE_URL_PLATFORM of production.
import path from "node:path";
import { config as loadEnv } from "dotenv";
import pg from "pg";

loadEnv({ path: path.resolve(import.meta.dirname, "../../../.env"), quiet: true });

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (see DEPLOYMENT.md §8)`);
  return v;
};
const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

const API = "https://console.neon.tech/api/v2";
const apiKey = need("NEON_API_KEY");
const project = need("NEON_PROJECT_ID");
const at = new Date(arg("--at") ?? Date.now() - 3_600_000);
if (Number.isNaN(at.getTime()) || at.getTime() > Date.now()) throw new Error("--at must be a past ISO time");
const keep = process.argv.includes("--keep");

async function neon<T>(method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${route}`, {
    method,
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Neon API ${method} ${route}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

/** The production URL with the branch's host: same role, password and database. */
const onBranch = (url: string, host: string) => {
  const u = new URL(url);
  u.host = host;
  u.searchParams.set("sslmode", "require");
  return u.toString();
};

async function connect(url: string): Promise<pg.Client> {
  // A new compute takes a few seconds to start.
  for (let attempt = 1; ; attempt++) {
    const c = new pg.Client({ connectionString: url, application_name: "dmhr-restore-drill" });
    try {
      await c.connect();
      return c;
    } catch (error) {
      await c.end().catch(() => undefined);
      if (attempt >= 20) throw error;
      await new Promise((r) => setTimeout(r, 3_000));
    }
  }
}

const started = Date.now();
const name = `restore-drill-${at.toISOString().replace(/[:.]/g, "-")}`;
const created = await neon<{ branch: { id: string }; endpoints: { host: string }[] }>(
  "POST",
  `/projects/${project}/branches`,
  {
    branch: {
      name,
      parent_timestamp: at.toISOString(),
      ...(process.env.NEON_PARENT_BRANCH_ID ? { parent_id: process.env.NEON_PARENT_BRANCH_ID } : {}),
    },
    endpoints: [{ type: "read_only" }],
  },
);
const host = created.endpoints[0]?.host;
console.log(`branch ${created.branch.id} (${name}) at ${at.toISOString()}`);

let failed = false;
try {
  if (!host) throw new Error("Neon returned no endpoint for the branch");
  const owner = await connect(onBranch(need("DATABASE_URL_OWNER"), host));
  const migrations = await owner.query<{ n: string; last: string | null }>(
    `SELECT count(*) AS n, max(migration_name) AS last FROM _prisma_migrations WHERE finished_at IS NOT NULL`,
  );
  await owner.end();

  // The platform role reads across tenants (BYPASSRLS): row counts of the billing and tenant
  // tables, the ones a restore must bring back.
  const platform = await connect(onBranch(need("DATABASE_URL_PLATFORM"), host));
  const counts: Record<string, number | string> = {};
  for (const table of ["tenant", "tenant_membership", "subscription", "invoice", "payment", "platform_audit_log"]) {
    try {
      const r = await platform.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`);
      counts[table] = Number(r.rows[0]!.n);
    } catch (error) {
      counts[table] = `unreadable: ${error instanceof Error ? error.message : String(error)}`;
      failed = true;
    }
  }
  await platform.end();

  const report = {
    drill: name,
    restoredTo: at.toISOString(),
    migrationsApplied: Number(migrations.rows[0]!.n),
    lastMigration: migrations.rows[0]!.last,
    counts,
    minutesToReadable: Math.round(((Date.now() - started) / 60_000) * 10) / 10,
  };
  if (!report.migrationsApplied) failed = true;
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : error);
} finally {
  if (keep) console.log(`kept branch ${created.branch.id}: delete it in the Neon console when done`);
  else {
    await neon("DELETE", `/projects/${project}/branches/${created.branch.id}`);
    console.log("branch deleted");
  }
}
process.exit(failed ? 1 : 0);
