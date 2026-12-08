// Phase 4 spikes 1–3 (ARCHITECTURE §18). Usage: pnpm --filter @dmhr/database spike [--keep]
// Creates a throwaway database `dmhr_spike` on the developer's Neon branch, applies the spike
// migration as dmhr_owner (direct), checks for drift, runs spikes.test.ts as dmhr_app and
// dmhr_platform through the POOLER, then drops the database (unless --keep).
import { execSync } from "node:child_process";
import path from "node:path";
import { config as loadEnv } from "dotenv";
import pg from "pg";
import { neonAdminUrl } from "../scripts/neon-admin-url";

loadEnv({ path: path.resolve(import.meta.dirname, "../../../.env"), quiet: true });

const SPIKE_DB = "dmhr_spike";
const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is empty. Run \`pnpm db:bootstrap\` first.`);
  return v;
};
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

const owner = need("DATABASE_URL_OWNER");
const env = {
  ...process.env,
  SPIKE_DATABASE_URL_OWNER: withDb(owner, SPIKE_DB),
  SPIKE_DATABASE_URL_APP: withDb(need("DATABASE_URL_APP"), SPIKE_DB),
  SPIKE_DATABASE_URL_PLATFORM: withDb(need("DATABASE_URL_PLATFORM"), SPIKE_DB),
};
const cwd = path.resolve(import.meta.dirname);
const run = (cmd: string) => execSync(cmd, { cwd, env, stdio: "inherit" });

// Creating and dropping the throwaway database runs as the branch's default owner: DROP ... WITH
// (FORCE) must end dmhr_app sessions that Neon's pooler keeps open, which needs pg_signal_backend.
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
await admin([`DROP DATABASE IF EXISTS ${SPIKE_DB} WITH (FORCE)`, `CREATE DATABASE ${SPIKE_DB} OWNER dmhr_owner`]);
await admin([
  `REVOKE CONNECT ON DATABASE ${SPIKE_DB} FROM PUBLIC`,
  `GRANT CONNECT ON DATABASE ${SPIKE_DB} TO dmhr_app, dmhr_platform`,
]);
console.log(`\n▶ created ${SPIKE_DB}`);

let failed = false;
try {
  console.log("\n▶ spike 2a: prisma migrate deploy (hand-edited SQL: RLS, EXCLUDE, trigger, grants)");
  run("pnpm exec prisma migrate deploy --config prisma.config.ts");

  console.log("\n▶ spike 2b: drift check, live database vs Prisma schema (exit code 0 = no drift)");
  try {
    run(
      "pnpm exec prisma migrate diff --config prisma.config.ts --from-config-datasource --to-schema prisma --exit-code",
    );
    console.log("✔ no drift");
  } catch {
    console.log("✖ drift detected. The SQL Prisma would run to 'fix' it:");
    run("pnpm exec prisma migrate diff --config prisma.config.ts --from-config-datasource --to-schema prisma --script");
    failed = true;
  }

  console.log("\n▶ spikes 1 and 3: vitest");
  run("pnpm exec vitest run --config vitest.config.ts");

  console.log("\n▶ spike 4: BetterAuth (packages/auth)");
  execSync("pnpm exec vitest run --config spikes/vitest.config.ts", {
    cwd: path.resolve(cwd, "../../auth"),
    env,
    stdio: "inherit",
  });
} catch {
  failed = true;
} finally {
  if (!keep) {
    await admin([`DROP DATABASE IF EXISTS ${SPIKE_DB} WITH (FORCE)`]);
    console.log(`\n▶ dropped ${SPIKE_DB}`);
  }
}
process.exit(failed ? 1 : 0);
