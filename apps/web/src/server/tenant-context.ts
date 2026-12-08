import "server-only";
import { headers } from "next/headers";
import { forbidden, notFound } from "next/navigation";
import { cache } from "react";
import { type ForbiddenReason, type TenantContext, resolveTenantContext } from "./context";
import { appDb } from "./db";
import { DomainError } from "./result";
import { getSession, requestMeta, requireSession } from "./session";

/** The page path, passed on by proxy.ts for the audit trail of support sessions. */
export const PATH_HEADER = "x-dmhr-path";

const resolve = cache(async (slug: string) => {
  const s = await getSession();
  if (!s) return { kind: "unauthenticated" } as const;
  const meta = await requestMeta();
  // Set by proxy.ts on every page request (a client-sent value is overwritten there).
  const path = (await headers()).get(PATH_HEADER);
  return resolveTenantContext(appDb(), {
    userId: s.user.id,
    session: s.session,
    slug,
    ...meta,
    path,
  });
});

/** Why the last tenant request was refused, for the forbidden page's wording. */
export const forbiddenReason = cache(async (slug: string): Promise<ForbiddenReason | null> => {
  const r = await resolve(slug);
  return r.kind === "forbidden" ? r.reason : null;
});

/**
 * For pages and layouts under /[tenantSlug] (ARCHITECTURE §5.2): runs once per request.
 * Not a member, or no such tenant → 404. Deactivated, revoked or suspended → 403.
 */
export async function getTenantContext(slug: string): Promise<TenantContext> {
  await requireSession(`/${slug}`);
  const r = await resolve(slug);
  if (r.kind === "ok") return r.ctx;
  if (r.kind === "forbidden") forbidden();
  notFound();
}

/**
 * For Server Actions: each action re-authenticates and re-authorizes itself (an action is a
 * public POST endpoint). The slug comes from the page the action was rendered on; the
 * membership check makes it safe.
 */
export async function actionContext(slug: unknown): Promise<TenantContext> {
  if (typeof slug !== "string" || slug.length > 40) throw new DomainError("NOT_FOUND");
  const r = await resolve(slug);
  if (r.kind === "unauthenticated") throw new DomainError("UNAUTHENTICATED");
  if (r.kind === "ok") return r.ctx;
  if (r.kind === "forbidden") {
    throw new DomainError(r.reason === "suspended" || r.reason === "cancelled" ? "TENANT_SUSPENDED" : "FORBIDDEN");
  }
  throw new DomainError("NOT_FOUND");
}

/**
 * For pages: a DAL read whose expected refusals become the not-found and no-access pages.
 * Out of scope reads as not found (PERMISSIONS §2).
 */
export async function pageRead<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof DomainError) {
      if (error.code === "FORBIDDEN" || error.code === "TENANT_SUSPENDED") forbidden();
      if (error.code === "NOT_FOUND" || error.code === "VALIDATION") notFound();
    }
    throw error;
  }
}
