import "server-only";
import { cookies } from "next/headers";
import { serverEnv } from "@/env";

/**
 * Carries the address between the steps of verification and password reset, so it never goes
 * in a URL (and from there into logs and browser history). HttpOnly, short-lived, path-bound.
 */
const COOKIES = { verify: "dmhr_verify_email", reset: "dmhr_reset_email" } as const;
export type PendingFlow = keyof typeof COOKIES;

type Pending = { email: string; next: string | null };

export async function setPendingEmail(flow: PendingFlow, email: string, next: string | null = null): Promise<void> {
  (await cookies()).set(COOKIES[flow], JSON.stringify({ email, next } satisfies Pending), {
    httpOnly: true,
    sameSite: "lax",
    secure: serverEnv().APP_URL.startsWith("https://"),
    path: "/",
    maxAge: 30 * 60,
  });
}

export async function getPending(flow: PendingFlow): Promise<Pending | null> {
  const raw = (await cookies()).get(COOKIES[flow])?.value;
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Pending>;
    if (typeof v.email !== "string") return null;
    return { email: v.email, next: typeof v.next === "string" ? safeNext(v.next) : null };
  } catch {
    return null;
  }
}

export async function getPendingEmail(flow: PendingFlow): Promise<string | null> {
  return (await getPending(flow))?.email ?? null;
}

export async function clearPendingEmail(flow: PendingFlow): Promise<void> {
  (await cookies()).delete(COOKIES[flow]);
}

/** Only same-site paths may follow sign-in (no open redirects). */
export function safeNext(value: unknown, fallback = "/select-tenant"): string {
  if (typeof value !== "string") return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (value.startsWith("/api/") || value.length > 500) return fallback;
  return value;
}
