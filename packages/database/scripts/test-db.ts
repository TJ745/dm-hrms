// Integration test harness (TESTING.md §2, §4, §5). Usage: pnpm test:integration [--keep]
//
// 1. Creates a throwaway database `dmhr_it_<random>` on the developer's (or CI's) Neon branch.
// 2. Applies every migration as dmhr_owner and fails on schema drift (`prisma migrate diff`).
// 3. Runs each package's `test:integration` script with DATABASE_URL_OWNER/APP/PLATFORM pointing
//    at the throwaway database, so the suites connect as the same roles production uses.
// 4. Drops the database, even after a failure (unless --keep).
//
// Every suite creates its own tenants, so suites never depend on each other's data.
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { config as loadEnv } from "dotenv";
import pg from "pg";
import { neonAdminUrl } from "./neon-admin-url";

loadEnv({ path: path.resolve(import.meta.dirname, "../../../.env"), quiet: true });

/** Packages with database-backed suites, in the order they run. */
const SUITES = ["@dmhr/database", "@dmhr/billing", "@dmhr/auth", "@dmhr/web", "@dmhr/worker", "@dmhr/realtime"];

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is empty. Run \`pnpm db:bootstrap\` first (see docs/SETUP.md).`);
  return v;
};
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

const db = `dmhr_it_${randomBytes(4).toString("hex")}`;
const env: NodeJS.ProcessEnv = {
  ...process.env,
  DATABASE_URL_OWNER: withDb(need("DATABASE_URL_OWNER"), db),
  DATABASE_URL_APP: withDb(need("DATABASE_URL_APP"), db),
  DATABASE_URL_PLATFORM: withDb(need("DATABASE_URL_PLATFORM"), db),
  INTEGRATION_DATABASE: db,
};
const repoRoot = path.resolve(import.meta.dirname, "../../..");
const run = (cmd: string, cwd = path.resolve(import.meta.dirname, "..")) =>
  execSync(cmd, { cwd, env, stdio: "inherit" });

// Creating and dropping runs as the branch's default owner: DROP ... WITH (FORCE) must end
// sessions that Neon's pooler keeps open, which needs pg_signal_backend (Phase 4 finding).
const adminUrl = neonAdminUrl(need("NEON_BOOTSTRAP_URL")).url;
async function admin(sql: string[]) {
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    for (const s of sql) await c.query(s);
  } finally {
    await c.end();
  }
}

const keep = process.argv.includes("--keep");
await admin([`CREATE DATABASE ${db} OWNER dmhr_owner`]);
await admin([
  `REVOKE CONNECT ON DATABASE ${db} FROM PUBLIC`,
  `GRANT CONNECT ON DATABASE ${db} TO dmhr_app, dmhr_platform`,
]);
console.log(`\n▶ created ${db}`);

let failed = false;
try {
  console.log("\n▶ prisma migrate deploy (owner role)");
  run("pnpm exec prisma migrate deploy");

  console.log("\n▶ drift check: live database vs Prisma schema");
  try {
    run("pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma --exit-code");
    console.log("✔ no drift");
  } catch {
    console.log("✖ drift detected. The SQL Prisma would run to 'fix' it:");
    run("pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma --script");
    failed = true;
  }

  const only = process.argv
    .find((a) => a.startsWith("--only="))
    ?.slice("--only=".length)
    .split(",");
  for (const pkg of SUITES.filter((s) => !only || only.includes(s))) {
    console.log(`\n▶ ${pkg}: test:integration`);
    try {
      run(`pnpm --filter ${pkg} run test:integration`, repoRoot);
    } catch {
      failed = true;
    }
  }
} finally {
  if (!keep) {
    await admin([`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`]);
    console.log(`\n▶ dropped ${db}`);
  } else {
    console.log(`\n▶ kept ${db}`);
  }
}
process.exit(failed ? 1 : 0);
