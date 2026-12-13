import "server-only";
import { CLIENT_IP_HEADER, pastAbsoluteLimit, resolveClientIp } from "@dmhr/auth";
import type { z } from "zod";
import { serverEnv } from "@/env";
import { auth } from "../auth";
import { type TenantContext, resolveTenantContext } from "../context";
import { appDb } from "../db";
import { errorFields, log } from "../log";
import { DomainError, type ErrorCode, toResult } from "../result";

/**
 * The mobile API (API_AND_SERVER_ACTIONS §5.2): JSON over HTTPS for the Expo app (D74). The
 * session comes from BetterAuth's Expo client (the session cookie in a header, kept in the
 * phone's secure storage); the tenant is resolved from the slug in the URL and the session,
 * exactly as for a web page, never from anything else the app sends.
 */

/**
 * Every mobile request carries this header. A browser can't add it to a cross-site request
 * without a CORS preflight, which this API never answers, so a page elsewhere can't use a
 * signed-in browser's cookie against it (ARCHITECTURE §15, CSRF).
 */
export const MOBILE_CLIENT_HEADER = "x-dmhr-client";
export const MOBILE_CLIENT_VALUE = "mobile";

export type MobileSession = { userId: string; session: { id: string; createdAt: Date } };
export type SessionResolver = (req: Request) => Promise<MobileSession | null>;

const STATUS: Record<ErrorCode, number> = {
  VALIDATION: 422,
  UNAUTHENTICATED: 401,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  FEATURE_DISABLED: 403,
  LIMIT_REACHED: 409,
  CONFLICT: 409,
  BUSINESS_RULE: 422,
  RATE_LIMITED: 429,
  TENANT_SUSPENDED: 403,
};

export function json(data: unknown, status = 200): Response {
  return Response.json({ data }, { status, headers: { "cache-control": "no-store" } });
}

export function errorResponse(error: DomainError): Response {
  const result = toResult(error);
  if (result.ok) throw new Error("unreachable");
  const headers: Record<string, string> = { "cache-control": "no-store" };
  if (error.code === "RATE_LIMITED" && error.params?.retryAfter)
    headers["retry-after"] = String(error.params.retryAfter);
  return Response.json({ error: result.error }, { status: STATUS[error.code], headers });
}

/** Zod issues → the same field errors of i18n keys the web gets. */
export function invalid(error: z.ZodError): DomainError {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const field = issue.path.length > 0 ? issue.path.join(".") : "_form";
    (fieldErrors[field] ??= []).push(issue.message.startsWith("errors.") ? issue.message : "errors.validation.invalid");
  }
  return new DomainError("VALIDATION", undefined, undefined, fieldErrors);
}

export function parse<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw invalid(parsed.error);
  return parsed.data;
}

/** The signed-in user from the BetterAuth session (the Expo client sends it as a cookie). */
export const sessionFromRequest: SessionResolver = async (req) => {
  const headers = new Headers(req.headers);
  const ip = clientIp(req);
  if (ip) headers.set(CLIENT_IP_HEADER, ip);
  else headers.delete(CLIENT_IP_HEADER);
  const result = await auth().api.getSession({ headers });
  if (!result) return null;
  if (pastAbsoluteLimit(result.session.createdAt)) {
    await appDb().session.deleteMany({ where: { id: result.session.id } });
    return null;
  }
  return { userId: result.user.id, session: { id: result.session.id, createdAt: result.session.createdAt } };
};

export function clientIp(req: Request): string | null {
  return resolveClientIp(req.headers, serverEnv().TRUSTED_PROXY_HOPS);
}

const REQUEST_ID = /^[0-9a-f-]{36}$/;

/** The member's context in the tenant named by the URL; refusals look like the web's. */
export async function mobileTenantContext(
  req: Request,
  s: MobileSession,
  slug: string,
  ip: string | null,
): Promise<TenantContext> {
  if (slug.length > 40) throw new DomainError("NOT_FOUND");
  const requestId = req.headers.get("x-request-id");
  const r = await resolveTenantContext(appDb(), {
    userId: s.userId,
    session: s.session,
    slug,
    ip,
    userAgent: req.headers.get("user-agent")?.slice(0, 500) ?? null,
    requestId: requestId && REQUEST_ID.test(requestId) ? requestId : null,
  });
  if (r.kind === "ok") return r.ctx;
  if (r.kind === "forbidden") {
    if (r.reason === "session_revoked") throw new DomainError("UNAUTHENTICATED");
    throw new DomainError(r.reason === "suspended" || r.reason === "cancelled" ? "TENANT_SUSPENDED" : "FORBIDDEN");
  }
  throw new DomainError("NOT_FOUND");
}

/** Reads a JSON body; an empty body is `{}`. Bodies over 64 KB are refused. */
export async function readBody(req: Request): Promise<unknown> {
  if (req.method === "GET" || req.method === "HEAD") return {};
  const text = await req.text();
  if (text.length > 64 * 1024) throw new DomainError("VALIDATION");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new DomainError("VALIDATION");
  }
}

/** Unexpected errors are logged and answered without details. */
export function unexpected(error: unknown, path: string): Response {
  log("error", "mobile api failed", { path, ...errorFields(error) });
  return Response.json(
    { error: { code: "INTERNAL", messageKey: "errors.unexpected" } },
    { status: 500, headers: { "cache-control": "no-store" } },
  );
}
