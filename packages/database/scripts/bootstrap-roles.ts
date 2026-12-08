/**
 * One-time (re-runnable) setup of a Neon branch for Dm HR (ARCHITECTURE §10.2).
 *
 * Input: NEON_BOOTSTRAP_URL in the repo-root .env: the branch's default owner (pooled or direct).
 * It:
 *   1. creates or updates the roles dmhr_owner, dmhr_app, dmhr_platform and dmhr_jobs with new random passwords;
 *   2. creates the database `dmhr`, owned by dmhr_owner, that only these roles can connect to;
 *   3. creates the `pgboss` schema owned by dmhr_jobs;
 *   4. writes DATABASE_URL_OWNER/APP/PLATFORM/JOBS into .env (pooled host for app and platform).
 * Passwords are never printed. Re-running rotates them.
 */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config as loadEnv } from "dotenv";
import pg from "pg";
import { neonAdminUrl } from "./neon-admin-url";

const envPath = path.resolve(import.meta.dirname, "../../../.env");
loadEnv({ path: envPath, quiet: true });

const DB_NAME = "dmhr";
const ROLES = {
  dmhr_owner: "LOGIN CREATEDB NOBYPASSRLS", // CREATEDB: shadow database for `prisma migrate dev` (local branches only)
  dmhr_app: "LOGIN NOBYPASSRLS",
  dmhr_platform: "LOGIN BYPASSRLS",
  dmhr_jobs: "LOGIN NOBYPASSRLS",
} as const;
type RoleName = keyof typeof ROLES;

function fail(message: string): never {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

const bootstrapUrl = process.env.NEON_BOOTSTRAP_URL;
if (!bootstrapUrl)
  fail("NEON_BOOTSTRAP_URL is empty in .env. Paste your Neon dev branch's owner connection string there.");

/** Neon's pooled host adds "-pooler" to the endpoint ID (the first DNS label). */
function pooledHost(host: string): string {
  const [first, ...rest] = host.split(".");
  return [`${first}-pooler`, ...rest].join(".");
}

const { url: adminUrl, wasPooled } = neonAdminUrl(bootstrapUrl);
const base = new URL(adminUrl);
if (wasPooled) console.log(`ℹ NEON_BOOTSTRAP_URL is the pooled connection; using the direct host ${base.hostname}.`);

function urlFor(role: RoleName, password: string, pooled: boolean): string {
  const u = new URL(base.toString());
  u.username = role;
  u.password = password;
  u.pathname = `/${DB_NAME}`;
  if (pooled) u.hostname = pooledHost(u.hostname);
  return u.toString();
}

async function main() {
  const admin = new pg.Client({ connectionString: adminUrl, application_name: "dmhr-bootstrap" });
  await admin.connect();
  const lit = (s: string) => admin.escapeLiteral(s);

  const { rows: ver } = await admin.query<{ server_version: string; current_user: string }>(
    "SELECT current_setting('server_version') AS server_version, current_user",
  );
  console.log(`Connected to Postgres ${ver[0]?.server_version} as ${ver[0]?.current_user}.`);

  // 1. Roles
  const passwords = {} as Record<RoleName, string>;
  for (const [role, attrs] of Object.entries(ROLES) as [RoleName, string][]) {
    const password = randomBytes(24).toString("base64url");
    passwords[role] = password;
    const { rowCount } = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
    const verb = rowCount ? "ALTER" : "CREATE";
    try {
      await admin.query(`${verb} ROLE ${role} WITH ${attrs} PASSWORD ${lit(password)}`);
    } catch (e) {
      fail(`Could not ${verb.toLowerCase()} role ${role} (${attrs}): ${(e as Error).message}`);
    }
    console.log(`  ${verb === "CREATE" ? "created" : "updated"} role ${role}`);
  }

  // The bootstrap user needs membership to create objects owned by these roles (Postgres 16+ rules).
  await admin.query("GRANT dmhr_owner, dmhr_jobs TO CURRENT_USER");
  // dmhr_owner creates the pgboss schema on behalf of dmhr_jobs (step 3).
  await admin.query("GRANT dmhr_jobs TO dmhr_owner");

  // 2. Database
  const { rowCount: dbExists } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [DB_NAME]);
  if (!dbExists) {
    await admin.query(`CREATE DATABASE ${DB_NAME} OWNER dmhr_owner`);
    console.log(`  created database ${DB_NAME}`);
  }
  await admin.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${DB_NAME} FROM PUBLIC`);
  await admin.query(`GRANT CONNECT ON DATABASE ${DB_NAME} TO dmhr_owner, dmhr_app, dmhr_platform, dmhr_jobs`);
  await admin.end();

  // 3. pgboss schema, created inside the new database by its owner.
  const owner = new pg.Client({
    connectionString: urlFor("dmhr_owner", passwords.dmhr_owner, false),
    application_name: "dmhr-bootstrap",
  });
  await owner.connect();
  await owner.query("CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION dmhr_jobs");
  await owner.end();
  console.log("  pgboss schema owned by dmhr_jobs");

  // 4. Write URLs into .env (only these four lines change).
  const values: Record<string, string> = {
    DATABASE_URL_OWNER: urlFor("dmhr_owner", passwords.dmhr_owner, false),
    DATABASE_URL_APP: urlFor("dmhr_app", passwords.dmhr_app, true),
    DATABASE_URL_PLATFORM: urlFor("dmhr_platform", passwords.dmhr_platform, true),
    DATABASE_URL_JOBS: urlFor("dmhr_jobs", passwords.dmhr_jobs, false),
  };
  let env = readFileSync(envPath, "utf8");
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${value}`;
    const re = new RegExp(`^${key}=.*$`, "m");
    env = re.test(env) ? env.replace(re, () => line) : `${env.trimEnd()}\n${line}\n`;
  }
  writeFileSync(envPath, env);
  console.log(`\n✔ Bootstrap complete. Wrote 4 connection URLs to ${envPath} (passwords not shown).`);
  console.log("  Next: pnpm --filter @dmhr/database migrate:deploy");
}

main().catch((e: unknown) => fail((e as Error).message));
