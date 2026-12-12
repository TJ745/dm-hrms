import "server-only";
import { type Auth, type AuthMail, createAuth } from "@dmhr/auth";
import { nextCookies } from "@dmhr/auth/next";
import { type Locale, LOCALE_COOKIE, defaultLocale, isLocale } from "@dmhr/i18n";
import { cookies } from "next/headers";
import { serverEnv } from "@/env";
import { activatePendingTenants } from "./dal/tenants";
import { appDb } from "./db";
import { errorFields, log } from "./log";
import { enqueue } from "./outbox";

/** The mobile app's URL scheme (apps/mobile/app.json). */
export const MOBILE_SCHEME = "dmhr://";

const globalForAuth = globalThis as unknown as { dmhrAuth?: Auth };

/** The BetterAuth instance (ADR-0005). Identity only: tenancy and permissions live in the DAL. */
export function auth(): Auth {
  if (globalForAuth.dmhrAuth) return globalForAuth.dmhrAuth;
  const env = serverEnv();
  globalForAuth.dmhrAuth = createAuth({
    db: appDb(),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.APP_URL,
    secureCookies: env.APP_URL.startsWith("https://"),
    sendMail: sendAuthMail,
    onEmailVerified: (userId) => activatePendingTenants(appDb(), userId),
    // The mobile app (D74): its scheme, and Expo Go during development.
    mobileOrigins: [MOBILE_SCHEME, ...(env.NODE_ENV === "production" ? [] : ["exp://*"])],
    // Lets Server Actions that call auth.api set and clear the session cookie.
    plugins: [nextCookies()],
    onError: (error, where) => log("error", "auth side effect failed", { where, ...errorFields(error) }),
  });
  return globalForAuth.dmhrAuth;
}

/** The recipient's language: their saved preference, else the current UI language, else Arabic. */
async function recipientLocale(email: string): Promise<Locale> {
  const user = await appDb().user.findUnique({ where: { email }, select: { locale: true } });
  if (isLocale(user?.locale)) return user.locale;
  try {
    const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
    if (isLocale(fromCookie)) return fromCookie;
  } catch {
    // Outside a request (not expected for auth mail): fall through to the default.
  }
  return defaultLocale;
}

/**
 * Auth emails go through the outbox like every other side effect (ADR-0007). They have no
 * tenant: they're about the person's account, not a workspace.
 */
async function sendAuthMail(mail: AuthMail): Promise<void> {
  const locale = await recipientLocale(mail.to);
  const params: Record<string, string | null> =
    mail.template === "security_notice"
      ? { event: mail.event, ip: mail.ip, userAgent: mail.userAgent, at: new Date().toISOString() }
      : { code: mail.code };
  await enqueue(appDb(), null, {
    type: "email.send",
    payload: { to: mail.to, locale, template: mail.template, params },
  });
}
