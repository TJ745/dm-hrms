// BetterAuth integration (TESTING.md §12 "Authentication"): the real flows against Postgres,
// as the dmhr_app role, with emails captured instead of sent.
import { createHmac, randomBytes } from "node:crypto";
import { createClient, withUser } from "@dmhr/database";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { type AuthMail, CLIENT_IP_HEADER, DISABLED_PATHS, SESSION_POLICY, createAuth } from "../src";

const url = process.env.DATABASE_URL_APP;
if (!url) throw new Error("DATABASE_URL_APP is not set: run through `pnpm test:integration`.");
const db = createClient({ connectionString: url, max: 3, applicationName: "dmhr-auth-test" });

let mails: AuthMail[] = [];
const verified: string[] = [];
const BASE = "http://localhost:3000";

const auth = createAuth({
  db,
  secret: randomBytes(32).toString("base64url"),
  baseURL: BASE,
  secureCookies: false,
  sendMail: async (m) => {
    mails.push(m);
  },
  onEmailVerified: async (userId) => {
    verified.push(userId);
  },
  mobileOrigins: ["dmhr://"],
});

afterAll(() => db.$disconnect());
beforeEach(() => {
  mails = [];
});

const email = () => `auth-${randomBytes(4).toString("hex")}@example.com`;
const password = "Sahm-Logistics-2026!";
const codeFor = (to: string, template: AuthMail["template"]) => {
  const m = mails.filter((x) => x.to === to && x.template === template).at(-1);
  if (!m || !("code" in m)) throw new Error(`no ${template} mail for ${to}`);
  return m.code;
};
/** Side effects run in the background: wait until they land. */
async function eventually<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 5000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (ok(v) || Date.now() - start > ms) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits), to act as the authenticator app. */
function totp(secretBase32: string, now = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of secretBase32.replace(/=+$/, "").toUpperCase())
    bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / 30)));
  const h = createHmac("sha1", key).update(counter).digest();
  const offset = h[h.length - 1]! & 0xf;
  const n = (h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return n.toString().padStart(6, "0");
}

async function signUpAndVerify(address = email()) {
  await auth.api.signUpEmail({ body: { name: "Noura Al-Otaibi", email: address, password } });
  const res = await auth.api.verifyEmailOTP({ body: { email: address, otp: codeFor(address, "verify_email") } });
  return { address, userId: res.user.id };
}

const cookieOf = (headers: Headers) =>
  (headers.getSetCookie?.() ?? [headers.get("set-cookie") ?? ""]).map((c) => c.split(";")[0]).join("; ");

describe("signup and email verification (D31–D33)", () => {
  it("creates the user with an Argon2id hash and emails a six-digit code, without a session", async () => {
    const address = email();
    const res = await auth.api.signUpEmail({ body: { name: "Noura", email: address, password } });
    expect(res.token).toBeNull();
    expect(codeFor(address, "verify_email")).toMatch(/^\d{6}$/);
    const account = await db.account.findFirstOrThrow({ where: { user: { email: address } } });
    expect(account.password).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    // The code is stored hashed, never as sent.
    const stored = await db.verification.findMany({ where: { identifier: { contains: address } } });
    expect(stored.some((v) => v.value.includes(codeFor(address, "verify_email")))).toBe(false);
  });

  it("refuses sign-in until verified, and sends a fresh code", async () => {
    const address = email();
    await auth.api.signUpEmail({ body: { name: "Noura", email: address, password } });
    mails = [];
    await expect(auth.api.signInEmail({ body: { email: address, password } })).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
    expect(codeFor(address, "verify_email")).toMatch(/^\d{6}$/);
  });

  it("verifying the code signs the user in and reports the verification", async () => {
    const { userId } = await signUpAndVerify();
    expect(verified).toContain(userId);
    expect((await db.session.count({ where: { userId } })) > 0).toBe(true);
  });

  it("a wrong code is refused, and attempts are limited", async () => {
    const address = email();
    await auth.api.signUpEmail({ body: { name: "Noura", email: address, password } });
    for (let i = 0; i < 3; i++) {
      await expect(auth.api.verifyEmailOTP({ body: { email: address, otp: "000000" } })).rejects.toBeTruthy();
    }
    // After the allowed attempts, even the right code no longer works.
    await expect(
      auth.api.verifyEmailOTP({ body: { email: address, otp: codeFor(address, "verify_email") } }),
    ).rejects.toBeTruthy();
  });

  it("signing up with an existing address looks the same, and tells the owner instead", async () => {
    const { address } = await signUpAndVerify();
    mails = [];
    const res = await auth.api.signUpEmail({ body: { name: "Someone", email: address, password: "another-password" } });
    expect(res.token).toBeNull();
    expect(mails).toEqual([
      expect.objectContaining({ template: "security_notice", event: "existing_account_signup", to: address }),
    ]);
  });
});

describe("sign-in, login history and notices", () => {
  it("records successes and failures in the user's login history", async () => {
    const { address, userId } = await signUpAndVerify();
    await auth.api.signInEmail({
      body: { email: address, password },
      headers: new Headers({ "user-agent": "Browser A" }),
    });
    await expect(auth.api.signInEmail({ body: { email: address, password: "wrong-password" } })).rejects.toBeTruthy();
    const events = await eventually(
      () => withUser(db, userId, (tx) => tx.loginEvent.findMany({ where: { userId }, orderBy: { at: "asc" } })),
      (e) => e.length >= 3,
    );
    expect(events.map((e) => e.outcome)).toEqual(expect.arrayContaining(["success", "failure"]));
  });

  it("emails a notice for a sign-in from a new browser", async () => {
    const { address, userId } = await signUpAndVerify();
    await auth.api.signInEmail({
      body: { email: address, password },
      headers: new Headers({ "user-agent": "Browser A" }),
    });
    await eventually(
      () => withUser(db, userId, (tx) => tx.loginEvent.count({ where: { userId, method: "password" } })),
      (n) => n >= 1,
    );
    mails = [];
    await auth.api.signInEmail({
      body: { email: address, password },
      headers: new Headers({ "user-agent": "Browser B" }),
    });
    const notices = await eventually(
      async () => mails.filter((m) => m.template === "security_notice"),
      (m) => m.length > 0,
    );
    expect(notices[0]).toMatchObject({ event: "new_sign_in", to: address });
  });
});

describe("two-factor (TOTP and emailed codes)", () => {
  it("enrols with an authenticator, then asks for the second factor at sign-in", async () => {
    const { address } = await signUpAndVerify();
    const { headers } = await auth.api.signInEmail({ body: { email: address, password }, returnHeaders: true });
    const cookie = cookieOf(headers);
    const enabled = await auth.api.enableTwoFactor({ body: { password }, headers: new Headers({ cookie }) });
    if (enabled.method !== "totp") throw new Error("expected TOTP enrolment");
    const secret = new URL(enabled.totpURI).searchParams.get("secret")!;
    expect(enabled.backupCodes.length).toBeGreaterThanOrEqual(10);
    await auth.api.verifyTOTP({ body: { code: totp(secret) }, headers: new Headers({ cookie }) });
    expect((await db.user.findUniqueOrThrow({ where: { email: address } })).twoFactorEnabled).toBe(true);
    await eventually(
      async () => mails.filter((m) => m.template === "security_notice"),
      (m) => m.length > 0,
    );
    expect(mails).toContainEqual(expect.objectContaining({ event: "two_factor_enabled" }));

    const first = await auth.api.signInEmail({ body: { email: address, password }, returnHeaders: true });
    expect(first.response).toMatchObject({ twoFactorRedirect: true });
    const challenge = cookieOf(first.headers);
    const done = await auth.api.verifyTOTP({
      body: { code: totp(secret) },
      headers: new Headers({ cookie: challenge }),
      returnHeaders: true,
    });
    expect(done.response.token).toBeTruthy();

    // The emailed code works as the second factor too (D32).
    mails = [];
    const second = await auth.api.signInEmail({ body: { email: address, password }, returnHeaders: true });
    const c2 = cookieOf(second.headers);
    await auth.api.sendTwoFactorOTP({ body: {}, headers: new Headers({ cookie: c2 }) });
    const code = codeFor(address, "two_factor_code");
    const viaEmail = await auth.api.verifyTwoFactorOTP({
      body: { code },
      headers: new Headers({ cookie: c2 }),
      returnHeaders: true,
    });
    expect(viaEmail.response.token).toBeTruthy();
  });
});

describe("password reset by emailed code", () => {
  it("resets the password and ends every session", async () => {
    const { address, userId } = await signUpAndVerify();
    await auth.api.signInEmail({ body: { email: address, password } });
    expect(await db.session.count({ where: { userId } })).toBeGreaterThan(0);

    await auth.api.requestPasswordResetEmailOTP({ body: { email: address } });
    const otp = codeFor(address, "reset_password");
    await auth.api.resetPasswordEmailOTP({ body: { email: address, otp, password: "A-new-password-2026" } });
    expect(await db.session.count({ where: { userId } })).toBe(0);
    await expect(auth.api.signInEmail({ body: { email: address, password } })).rejects.toBeTruthy();
    await auth.api.signInEmail({ body: { email: address, password: "A-new-password-2026" } });
    await eventually(
      async () => mails.filter((m) => m.template === "security_notice"),
      (m) => m.length > 0,
    );
    expect(mails).toContainEqual(expect.objectContaining({ event: "password_changed" }));
  });

  it("asking for a reset for an unknown address sends nothing and reveals nothing", async () => {
    const res = await auth.api.requestPasswordResetEmailOTP({ body: { email: email() } });
    expect(res).toMatchObject({ success: true });
    expect(mails).toEqual([]);
  });
});

describe("HTTP surface", () => {
  const post = (path: string, body: unknown, ip = "198.51.100.7") =>
    auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE, [CLIENT_IP_HEADER]: ip },
        body: JSON.stringify(body),
      }),
    );

  it("disabled endpoints don't exist (passwordless sign-in would bypass 2FA)", async () => {
    for (const path of ["/sign-in/email-otp", "/request-password-reset", "/sign-in/social"]) {
      expect(DISABLED_PATHS).toContain(path);
      expect((await post(path, { email: "a@example.com", otp: "123456" })).status).toBe(404);
    }
  });

  it("rate-limits sign-in attempts per IP", async () => {
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 20}`;
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++)
      statuses.push(
        (await post("/sign-in/email", { email: "nobody@example.com", password: "wrong-password" }, ip)).status,
      );
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe("mobile app sessions (D75)", () => {
  // The Expo client sends no Origin header; it names the app's scheme in `expo-origin`.
  const signIn = (address: string, headers: Record<string, string>) =>
    auth.handler(
      new Request(`${BASE}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json", [CLIENT_IP_HEADER]: "198.51.100.9", ...headers },
        body: JSON.stringify({ email: address, password }),
      }),
    );
  const lifetimeHours = async (userId: string) => {
    const s = await withUser(db, userId, (tx) =>
      tx.session.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: "desc" } }),
    );
    return (s.expiresAt.getTime() - s.createdAt.getTime()) / 3_600_000;
  };

  it("a phone's session lasts the 30-day limit; a browser's the 12-hour idle limit", async () => {
    const { address, userId } = await signUpAndVerify();
    const phone = await signIn(address, { "expo-origin": "dmhr://" });
    expect(phone.status).toBe(200);
    expect(Math.round(await lifetimeHours(userId))).toBe(SESSION_POLICY.absoluteSeconds / 3600);

    const browser = await signIn(address, { origin: BASE });
    expect(browser.status).toBe(200);
    expect(Math.round(await lifetimeHours(userId))).toBe(SESSION_POLICY.idleSeconds / 3600);
  });

  it("only the app's own scheme gets the longer session", async () => {
    const { address, userId } = await signUpAndVerify();
    expect((await signIn(address, { "expo-origin": "other://" })).status).toBe(200);
    expect(Math.round(await lifetimeHours(userId))).toBe(SESSION_POLICY.idleSeconds / 3600);
  });
});
