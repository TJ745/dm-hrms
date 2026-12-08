// Phase 4 spike 4 (ARCHITECTURE §18): BetterAuth on Prisma 7 with Argon2id, phone-number, two-factor
// and Expo plugins, and database rate-limit storage. Run through packages/database/spikes/run.ts.
import { expo } from "@better-auth/expo";
import { prismaAdapter } from "@better-auth/prisma-adapter";
import { PrismaPg } from "@prisma/adapter-pg";
import { betterAuth } from "better-auth";
import { phoneNumber, twoFactor } from "better-auth/plugins";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../database/spikes/generated/client";
import { hashPassword, verifyPassword } from "../src";

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.SPIKE_DATABASE_URL_APP ?? "",
    max: 3,
    application_name: "spike-auth",
  }),
});
const otps = new Map<string, string>();

const auth = betterAuth({
  secret: "spike-only-secret-that-is-long-enough-0123456789",
  baseURL: "http://localhost:3000",
  database: prismaAdapter(prisma as never, { provider: "postgresql" }),
  // Let Prisma generate UUIDv7 keys (DATABASE.md) instead of BetterAuth's string IDs.
  advanced: { database: { generateId: false } },
  emailAndPassword: { enabled: true, password: { hash: hashPassword, verify: verifyPassword } },
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 100,
    customRules: { "/sign-in/email": { window: 60, max: 3 } },
  },
  plugins: [
    phoneNumber({
      sendOTP: ({ phoneNumber: phone, code }) => {
        otps.set(phone, code);
      },
      // D7 allows phone-only logins; BetterAuth still requires user.email (finding for Phase 5).
      signUpOnVerification: {
        getTempEmail: (phone) => `${phone.replace(/\D/g, "")}@phone.invalid`,
        getTempName: (phone) => phone,
      },
    }),
    twoFactor({ issuer: "Dm HR" }),
    expo(),
  ],
});

afterAll(async () => {
  await prisma.$disconnect();
});

const email = "noura.hr@example.com";
const password = "Sahm-Logistics-2026!";

describe("spike 4: BetterAuth on Prisma 7", () => {
  it("signs up with email and password, storing an Argon2id hash and a UUIDv7 user ID", async () => {
    const res = await auth.api.signUpEmail({ body: { email, password, name: "Noura Al-Otaibi" } });
    expect(res.user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
    const account = await prisma.account.findFirstOrThrow({ where: { userId: res.user.id, providerId: "credential" } });
    expect(account.password).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
  });

  it("signs in with the right password and refuses the wrong one", async () => {
    const ok = await auth.api.signInEmail({ body: { email, password } });
    expect(ok.token).toBeTruthy();
    await expect(auth.api.signInEmail({ body: { email, password: "wrong-password-123" } })).rejects.toThrow();
  });

  it("signs up a phone-only user through OTP verification", async () => {
    const phone = "+966501234567";
    await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: phone } });
    const code = otps.get(phone);
    expect(code).toMatch(/^\d{6}$/);
    await auth.api.verifyPhoneNumber({ body: { phoneNumber: phone, code: code ?? "" } });
    const user = await prisma.user.findUniqueOrThrow({ where: { phoneNumber: phone } });
    expect(user.phoneNumberVerified).toBe(true);
    expect(user.email).toBe("966501234567@phone.invalid");
  });

  it("starts two-factor enrolment for a signed-in user", async () => {
    const { headers } = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
    const cookie = headers.get("set-cookie") ?? "";
    const res = await auth.api.enableTwoFactor({ body: { password }, headers: new Headers({ cookie }) });
    expect(res.method).toBe("totp");
    expect("totpURI" in res ? res.totpURI : "").toMatch(/^otpauth:\/\/totp\/Dm%20HR/);
    expect(await prisma.twoFactor.count()).toBe(1);
  });

  it("rate-limits sign-in attempts with counters stored in Postgres", async () => {
    const attempt = () =>
      auth.handler(
        new Request("http://localhost:3000/api/auth/sign-in/email", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "203.0.113.7",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({ email, password: "wrong-password-123" }),
        }),
      );
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await attempt()).status);
    expect(statuses.slice(0, 3).every((s) => s === 401)).toBe(true);
    expect(statuses[4]).toBe(429);
    const row = await prisma.rateLimit.findFirstOrThrow({ where: { key: { contains: "sign-in" } } });
    expect(typeof row.lastRequest).toBe("bigint");
  });

  it("loads the Expo plugin", () => {
    expect(auth.options.plugins?.some((p) => p.id === "expo")).toBe(true);
  });
});
