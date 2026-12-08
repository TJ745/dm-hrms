import "server-only";
import { type PlatformPermission, type PlatformRole, platformCan } from "@dmhr/permissions";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import type { z } from "zod";
import { platformAdminOf } from "../../platform/console";
import { type ActionResult, DomainError, toResult, validationError } from "../../result";
import { getSession, requestMeta, requireSession } from "../../session";

/**
 * Platform staff (MODULES A): an active `platform_admin` row and two-factor sign-in.
 * Platform access is never derived from a tenant membership.
 */
export type PlatformContext = {
  userId: string;
  name: string;
  role: PlatformRole;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  now: () => Date;
};

type Resolved =
  { kind: "ok"; ctx: PlatformContext } | { kind: "unauthenticated" } | { kind: "not_admin" } | { kind: "needs_2fa" };

const resolve = cache(async (): Promise<Resolved> => {
  const s = await getSession();
  if (!s) return { kind: "unauthenticated" };
  const admin = await platformAdminOf(s.user.id);
  if (!admin || !admin.active) return { kind: "not_admin" };
  if (!admin.twoFactorEnabled) return { kind: "needs_2fa" };
  const meta = await requestMeta();
  return {
    kind: "ok",
    ctx: { userId: s.user.id, name: s.user.name, role: admin.role, ...meta, now: () => new Date() },
  };
});

/**
 * For pages and the layout under /platform. Anyone who isn't platform staff sees a 404, so the
 * console's existence isn't advertised. Staff without 2FA are sent to set it up.
 */
export async function getPlatformContext(): Promise<PlatformContext> {
  await requireSession("/platform");
  const r = await resolve();
  if (r.kind === "ok") return r.ctx;
  if (r.kind === "needs_2fa") redirect("/account?require=2fa");
  notFound();
}

/** Whether the signed-in user is platform staff (for the account menu link). */
export async function isPlatformStaff(): Promise<boolean> {
  const r = await resolve();
  return r.kind === "ok" || r.kind === "needs_2fa";
}

export function platformAllows(ctx: PlatformContext, permission: PlatformPermission): boolean {
  return platformCan(ctx.role, permission);
}

export function requirePlatform(ctx: PlatformContext, permission: PlatformPermission): void {
  if (!platformCan(ctx.role, permission)) throw new DomainError("FORBIDDEN");
}

/** For pages: a permission the page needs, as the not-found page (like a tenant out of scope). */
export function pageRequirePlatform(ctx: PlatformContext, permission: PlatformPermission): void {
  if (!platformCan(ctx.role, permission)) notFound();
}

/**
 * The body of every platform Server Action: validate, re-check staff status, 2FA and the
 * permission from the session (never from the page), run, map expected errors.
 */
export async function platformAction<S extends z.ZodType, T>(
  permission: PlatformPermission,
  schema: S,
  input: unknown,
  fn: (ctx: PlatformContext, data: z.infer<S>) => Promise<T>,
  revalidate?: string,
): Promise<ActionResult<T>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  try {
    const r = await resolve();
    if (r.kind === "unauthenticated") throw new DomainError("UNAUTHENTICATED");
    if (r.kind !== "ok") throw new DomainError("FORBIDDEN");
    requirePlatform(r.ctx, permission);
    const data = await fn(r.ctx, parsed.data);
    if (revalidate) revalidatePath(`/platform${revalidate}`, "layout");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof DomainError) return toResult(error);
    throw error;
  }
}

/** For console pages: a DAL read whose refusals become the not-found page (nothing is advertised). */
export async function platformRead<T>(read: () => T | Promise<T>): Promise<Awaited<T>> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof DomainError && ["FORBIDDEN", "NOT_FOUND", "VALIDATION"].includes(error.code)) notFound();
    throw error;
  }
}
