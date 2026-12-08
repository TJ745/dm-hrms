/**
 * Grants platform-console access to an existing Dm HR account (MODULES A): the first super
 * admin, before anyone can use the console's Staff page. Re-running updates the role and
 * turns the access back on.
 *
 *   pnpm db:grant-admin <email> [super_admin|support|billing]
 *
 * Uses DATABASE_URL_PLATFORM from the repo-root .env. The person signs in as usual and must
 * turn on two-step verification before the console opens. Nothing secret is printed.
 */
import path from "node:path";
import { config as loadEnv } from "dotenv";
import { createClient } from "../src/client";

loadEnv({ path: path.resolve(import.meta.dirname, "../../../.env"), quiet: true });

const ROLES = ["super_admin", "support", "billing"] as const;
type Role = (typeof ROLES)[number];

function fail(message: string): never {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

const [email, roleArg = "super_admin"] = process.argv.slice(2);
if (!email || !email.includes("@")) fail("Usage: pnpm db:grant-admin <email> [super_admin|support|billing]");
if (!(ROLES as readonly string[]).includes(roleArg))
  fail(`Unknown role "${roleArg}". Use one of: ${ROLES.join(", ")}.`);
const role = roleArg as Role;
const url = process.env.DATABASE_URL_PLATFORM;
if (!url) fail("DATABASE_URL_PLATFORM is empty in .env. Run `pnpm db:bootstrap` first.");

const db = createClient({ connectionString: url, max: 1, applicationName: "dmhr-grant-admin" });
try {
  const user = await db.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: { id: true, twoFactorEnabled: true },
  });
  if (!user) fail(`No Dm HR account uses ${email}. Sign up first, then run this again.`);
  await db.platformAdmin.upsert({
    where: { userId: user.id },
    create: { userId: user.id, role },
    update: { role, active: true },
  });
  await db.platformAuditLog.createMany({
    data: [{ actorUserId: null, action: "staff.grant_cli", details: { email, role } }],
  });
  console.log(`✔ ${email} is platform staff (${role}).`);
  if (!user.twoFactorEnabled)
    console.log("ℹ They must turn on two-step verification (Account settings) before the console opens.");
} finally {
  await db.$disconnect();
}
