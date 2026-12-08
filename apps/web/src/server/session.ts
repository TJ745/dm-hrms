import "server-only";
import { CLIENT_IP_HEADER, pastAbsoluteLimit, resolveClientIp } from "@dmhr/auth";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { serverEnv } from "@/env";
import { auth } from "./auth";
import { appDb } from "./db";

export type CurrentSession = {
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    twoFactorEnabled: boolean;
    locale: string | null;
    digitPreference: "latn" | "arab";
    showHijri: boolean;
  };
  session: { id: string; createdAt: Date; expiresAt: Date };
};

/**
 * The signed-in user, read from the database on every request (cookie cache off,
 * ARCHITECTURE §7.2). Sessions past the 30-day absolute limit are deleted here.
 */
export const getSession = cache(async (): Promise<CurrentSession | null> => {
  // headers() first: while prerendering it defers the work to request time, before auth()
  // needs the server environment (secrets aren't available at build).
  const h = new Headers(await headers());
  // The cookie jar, not the raw Cookie header: when a Server Action has just replaced the
  // session (2FA on or off, password change), the page re-renders in the same request and must
  // see the new token, not the deleted one.
  const jar = (await cookies()).toString();
  if (jar) h.set("cookie", jar);
  else h.delete("cookie");
  const result = await auth().api.getSession({ headers: h });
  if (!result) return null;
  const { user, session } = result;
  if (pastAbsoluteLimit(session.createdAt)) {
    await appDb().session.deleteMany({ where: { id: session.id } });
    return null;
  }
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      twoFactorEnabled: Boolean((user as { twoFactorEnabled?: boolean }).twoFactorEnabled),
      locale: (user as { locale?: string | null }).locale ?? null,
      digitPreference: (user as { digitPreference?: string }).digitPreference === "arab" ? "arab" : "latn",
      showHijri: Boolean((user as { showHijri?: boolean }).showHijri),
    },
    session: { id: session.id, createdAt: session.createdAt, expiresAt: session.expiresAt },
  };
});

/** For pages: the session, or a redirect to sign-in that returns here afterwards. */
export async function requireSession(returnTo?: string): Promise<CurrentSession> {
  const s = await getSession();
  if (!s) redirect(returnTo ? `/login?next=${encodeURIComponent(returnTo)}` : "/login");
  return s;
}

/** The client's address: see `resolveClientIp` (configured with TRUSTED_PROXY_HOPS). */
function ipFrom(h: Headers): string | null {
  return resolveClientIp(h, serverEnv().TRUSTED_PROXY_HOPS);
}

/**
 * The request's headers for `auth.api` calls, with the client address resolved into the one
 * header BetterAuth reads (its rate limiter, session records and login history). Any value the
 * client sent in that header is replaced.
 */
export async function authHeaders(): Promise<Headers> {
  const h = new Headers(await headers());
  const ip = ipFrom(h);
  if (ip) h.set(CLIENT_IP_HEADER, ip);
  else h.delete(CLIENT_IP_HEADER);
  return h;
}

const REQUEST_ID = /^[0-9a-f-]{36}$/;

/** Request metadata for audit entries and login history. */
export async function requestMeta(): Promise<{
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}> {
  const h = await headers();
  const requestId = h.get("x-request-id");
  return {
    ip: ipFrom(h),
    userAgent: h.get("user-agent")?.slice(0, 500) ?? null,
    // Set by proxy.ts; a client-supplied value is only kept if it has the same shape.
    requestId: requestId && REQUEST_ID.test(requestId) ? requestId : null,
  };
}
