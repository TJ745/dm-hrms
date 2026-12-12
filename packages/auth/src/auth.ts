import { expo } from "@better-auth/expo";
import { prismaAdapter } from "@better-auth/prisma-adapter";
import { type DbClient, withUser } from "@dmhr/database";
import { type BetterAuthPlugin, betterAuth } from "better-auth";
import { createAuthMiddleware, isAPIError } from "better-auth/api";
import { emailOTP, twoFactor } from "better-auth/plugins";
import { hashPassword, verifyPassword } from "./password";
import { SESSION_POLICY } from "./session";

/**
 * Security notices (MODULES P: account security, email, mandatory). `existing_account_signup`
 * tells the owner of an address that someone tried to sign up with it: the signup form itself
 * answers the same way for new and existing addresses, so it never reveals who has an account.
 */
export type SecurityEvent =
  "new_sign_in" | "password_changed" | "two_factor_enabled" | "two_factor_disabled" | "existing_account_signup";

/** Emails the auth layer asks the app to send. The app writes them to the outbox (ADR-0007). */
export type AuthMail =
  | { template: "verify_email" | "reset_password" | "two_factor_code"; to: string; code: string }
  | { template: "security_notice"; to: string; event: SecurityEvent; ip: string | null; userAgent: string | null };

export type CreateAuthOptions = {
  /** Client on the dmhr_app role. Identity tables are class A (no RLS); login_event is class U. */
  db: DbClient;
  secret: string;
  baseURL: string;
  /** Secure cookies (HTTPS). Off only for local development over http://localhost. */
  secureCookies: boolean;
  sendMail: (mail: AuthMail) => Promise<void>;
  /** Called once an address is verified (D33: the signup's workspace starts its trial). */
  onEmailVerified?: (userId: string) => Promise<void>;
  /**
   * Origins of the mobile app (its URL scheme, such as `dmhr://`, and `exp://` in development),
   * which the Expo client sends in its `expo-origin` header.
   */
  mobileOrigins?: string[];
  /** Extra plugins from the host app, such as `nextCookies()` in Next.js. */
  plugins?: BetterAuthPlugin[];
  /** Reports errors in side effects (login history, notices) that must not fail a sign-in. */
  onError?: (error: unknown, where: string) => void;
};

/**
 * Endpoints Dm HR doesn't offer. Passwordless sign-in by emailed code would bypass the
 * two-factor check (the 2FA hook only watches password sign-ins), link-based reset is
 * replaced by the emailed code (D32), and social login, email change and account deletion
 * aren't in scope.
 */
export const DISABLED_PATHS = [
  "/sign-in/email-otp",
  "/sign-in/social",
  "/callback/:id",
  "/link-social",
  "/unlink-account",
  "/get-access-token",
  "/refresh-token",
  "/account-info",
  "/request-password-reset",
  "/reset-password",
  "/reset-password/:token",
  "/forget-password/email-otp",
  "/send-verification-email",
  "/verify-email",
  "/change-email",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
  "/delete-user",
  "/delete-user/callback",
  "/update-session",
];

/** Paths whose outcome is a sign-in, with the method recorded in login_event. */
const SIGN_IN_PATHS: Record<string, string> = {
  "/sign-in/email": "password",
  "/two-factor/verify-totp": "password+totp",
  "/two-factor/verify-otp": "password+email_code",
  "/two-factor/verify-backup-code": "password+backup_code",
  "/email-otp/verify-email": "email_verification",
};

/**
 * The client address, resolved once by the host app (see `resolveClientIp`) and passed in this
 * header, which the host always overwrites. BetterAuth's own rate limiter and session records
 * read the same header, so nothing here trusts the raw, client-controlled X-Forwarded-For.
 */
export const CLIENT_IP_HEADER = "x-dmhr-client-ip";

export function clientIp(headers: Headers | undefined): string | null {
  return headers?.get(CLIENT_IP_HEADER) || null;
}

/**
 * The address that the outermost trusted proxy saw. Each proxy appends the address it received
 * from, so with `trustedProxyHops` proxies in front, the client is that many entries from the
 * right; anything further left was sent by the client and can be forged. Next.js fills the
 * header with the socket address only when it is absent, so with no proxy (local development)
 * the rightmost entry is used and a forged header is trusted: always run behind a proxy in
 * production (ARCHITECTURE §16).
 */
export function resolveClientIp(headers: Headers, trustedProxyHops: number): string | null {
  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (chain.length === 0) return headers.get("x-real-ip")?.trim() || null;
  const ip = chain[Math.max(0, chain.length - Math.max(1, trustedProxyHops))]!;
  return ip.length <= 64 ? ip : null;
}

/** The Expo client marks its requests with the app's origin (D75). */
export const MOBILE_ORIGIN_HEADER = "expo-origin";

/** A request from the app: its `expo-origin` is one of the app's origins (`exp://*` matches a prefix). */
export function isMobileRequest(headers: Headers | undefined | null, origins: readonly string[]): boolean {
  const origin = headers?.get(MOBILE_ORIGIN_HEADER);
  if (!origin) return false;
  return origins.some((o) => (o.endsWith("*") ? origin.startsWith(o.slice(0, -1)) : origin === o));
}

export function createAuth(options: CreateAuthOptions) {
  const { db, sendMail } = options;
  const report = (where: string) => (error: unknown) => options.onError?.(error, where);

  /** Side effects never block or fail the auth flow itself. */
  const background = (where: string, task: () => Promise<void>) => {
    task().catch(report(where));
  };

  const recordLogin = async (input: {
    userId: string;
    method: string;
    outcome: "success" | "failure" | "two_factor_required";
    headers: Headers | undefined;
  }) => {
    const ip = clientIp(input.headers);
    const userAgent = input.headers?.get("user-agent")?.slice(0, 500) ?? null;
    const { isNew, email } = await withUser(db, input.userId, async (tx) => {
      // A device is "new" when the user has signed in before, but never from this browser.
      let isNew = false;
      if (input.outcome === "success" && input.method !== "email_verification") {
        const previous = await tx.loginEvent.findMany({
          where: { userId: input.userId, outcome: "success" },
          select: { userAgent: true },
          orderBy: { at: "desc" },
          take: 200,
        });
        isNew = previous.length > 0 && !previous.some((p) => p.userAgent === userAgent);
      }
      await tx.loginEvent.create({
        data: { userId: input.userId, method: input.method, outcome: input.outcome, ip, userAgent },
      });
      const user = await tx.user.findUnique({ where: { id: input.userId }, select: { email: true } });
      return { isNew, email: user?.email ?? null };
    });
    if (isNew && email) await sendMail({ template: "security_notice", to: email, event: "new_sign_in", ip, userAgent });
  };

  const notice = async (userId: string, event: SecurityEvent, headers: Headers | undefined) => {
    const user = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (!user) return;
    await sendMail({
      template: "security_notice",
      to: user.email,
      event,
      ip: clientIp(headers),
      userAgent: headers?.get("user-agent")?.slice(0, 500) ?? null,
    });
  };

  return betterAuth({
    appName: "Dm HR",
    secret: options.secret,
    baseURL: options.baseURL,
    database: prismaAdapter(db as never, { provider: "postgresql" }),
    disabledPaths: DISABLED_PATHS,
    telemetry: { enabled: false },

    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      password: { hash: hashPassword, verify: verifyPassword },
      revokeSessionsOnPasswordReset: true,
      // The emailed-code reset doesn't end other sessions on its own: a reset must.
      onPasswordReset: async ({ user }, request) => {
        await db.session.deleteMany({ where: { userId: user.id } });
        background("notice:password_reset", () => notice(user.id, "password_changed", request?.headers));
      },
      onExistingUserSignUp: async ({ user }, request) => {
        await notice(user.id, "existing_account_signup", request?.headers);
      },
    },

    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      afterEmailVerification: async (user) => {
        await options.onEmailVerified?.(user.id);
      },
    },

    user: {
      additionalFields: {
        locale: { type: "string", required: false, input: false },
        digitPreference: { type: "string", required: false, input: false, defaultValue: "latn" },
        showHijri: { type: "boolean", required: false, input: false, defaultValue: false },
      },
    },

    session: {
      expiresIn: SESSION_POLICY.idleSeconds,
      updateAge: SESSION_POLICY.refreshAfterSeconds,
      // Off: revocation and deactivation must take effect on the next request (ARCHITECTURE §7.2).
      cookieCache: { enabled: false },
    },

    rateLimit: {
      // Applies to the HTTP endpoints (/api/auth, the mobile app). Server Actions that call
      // auth.api directly are limited by the web app's own database limiter.
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 300, max: 5 },
        "/email-otp/*": { window: 60, max: 3 },
        "/two-factor/*": { window: 60, max: 5 },
        "/change-password": { window: 60, max: 5 },
      },
    },

    advanced: {
      cookiePrefix: "dmhr",
      useSecureCookies: options.secureCookies,
      // Prisma generates UUIDv7 keys (DATABASE.md §1).
      database: { generateId: false },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },

    ...(options.mobileOrigins?.length ? { trustedOrigins: options.mobileOrigins } : {}),

    databaseHooks: {
      session: {
        create: {
          // D75: a session signed in from the mobile app lasts the absolute limit (30 days)
          // instead of the 12-hour idle limit. BetterAuth refreshes a session only in the last
          // `expiresIn` of its life, and the app ends it at the absolute limit anyway.
          before: async (session, ctx) => {
            const headers = ctx?.headers ?? ctx?.request?.headers;
            if (!isMobileRequest(headers, options.mobileOrigins ?? [])) return;
            const createdAt = session.createdAt ?? new Date();
            return {
              data: { ...session, expiresAt: new Date(createdAt.getTime() + SESSION_POLICY.absoluteSeconds * 1000) },
            };
          },
        },
      },
      user: {
        update: {
          after: async (user, ctx) => {
            const path = ctx?.path ?? "";
            const headers = ctx?.headers ?? ctx?.request?.headers;
            // BetterAuth sets two_factor_enabled only when it changes (enable confirmed, or disable).
            if (user.twoFactorEnabled === true && path.startsWith("/two-factor/") && path !== "/two-factor/disable") {
              background("notice:2fa_on", () => notice(user.id, "two_factor_enabled", headers));
            } else if (user.twoFactorEnabled === false && path === "/two-factor/disable") {
              background("notice:2fa_off", () => notice(user.id, "two_factor_disabled", headers));
            }
          },
        },
      },
    },

    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        const headers = ctx.headers ?? ctx.request?.headers;
        const returned = ctx.context.returned;
        const failed = isAPIError(returned);

        if (ctx.path === "/change-password" && !failed && ctx.context.session) {
          const userId = ctx.context.session.user.id;
          background("notice:password_changed", () => notice(userId, "password_changed", headers));
          return;
        }

        const method = SIGN_IN_PATHS[ctx.path];
        if (!method) return;
        const newSession = ctx.context.newSession;
        if (newSession) {
          const userId = newSession.user.id;
          background("login_event", () => recordLogin({ userId, method, outcome: "success", headers }));
          return;
        }
        if (ctx.path === "/sign-in/email") {
          const email = typeof ctx.body?.email === "string" ? ctx.body.email.toLowerCase() : null;
          const user = email ? await db.user.findUnique({ where: { email }, select: { id: true } }) : null;
          if (!user) return;
          const twoFactor =
            !failed && typeof returned === "object" && returned !== null && "twoFactorRedirect" in returned;
          background("login_event", () =>
            recordLogin({ userId: user.id, method, outcome: twoFactor ? "two_factor_required" : "failure", headers }),
          );
        }
      }),
    },

    plugins: [
      emailOTP({
        otpLength: 6,
        // Ten minutes: the code goes through the outbox and an SMTP relay before it arrives.
        expiresIn: 600,
        allowedAttempts: 3,
        storeOTP: "hashed",
        overrideDefaultEmailVerification: true,
        disableSignUp: true,
        sendVerificationOTP: async ({ email, otp, type }) => {
          if (type === "email-verification") await sendMail({ template: "verify_email", to: email, code: otp });
          else if (type === "forget-password") await sendMail({ template: "reset_password", to: email, code: otp });
          // "sign-in" and "change-email" are disabled paths: nothing to send.
        },
      }),
      twoFactor({
        issuer: "Dm HR",
        otpOptions: {
          digits: 6,
          period: 10, // minutes
          storeOTP: "hashed",
          sendOTP: async ({ user, otp }) => {
            await sendMail({ template: "two_factor_code", to: user.email, code: otp });
          },
        },
      }),
      expo(),
      ...(options.plugins ?? []),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
