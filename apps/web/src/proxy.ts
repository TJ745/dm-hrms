import { type NextRequest, NextResponse } from "next/server";
import { serverEnv } from "@/env";

// ARCHITECTURE §7.3: cheap checks only, no database access and no authorization decisions.
// Security headers (CSP with a per-request nonce, HSTS, no framing), a request ID for logs and
// error references, and a redirect to /login when a protected page has no session cookie.

const SESSION_COOKIES = ["dmhr.session_token", "__Secure-dmhr.session_token"];

/** Paths anyone may open. Everything else needs a session cookie (the DAL still checks it). */
// /kiosk: the QR display of a paired device, which has no session (D49).
const PUBLIC_PREFIXES = ["/login", "/signup", "/verify-email", "/reset-password", "/two-factor", "/invite/", "/kiosk"];

function isPublic(pathname: string): boolean {
  return (
    pathname === "/" ||
    PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : `${p}/`))
  );
}

/**
 * Where the browser PUTs files with a signed URL (ARCHITECTURE §11), the same host the S3 client
 * signs for: the endpoint itself with path-style addressing, otherwise the bucket's subdomain.
 */
function storageOrigin(env: ReturnType<typeof serverEnv>): string {
  if (!env.S3_ENDPOINT) return `https://${env.S3_BUCKET}.s3.${env.S3_REGION}.amazonaws.com`;
  const endpoint = new URL(env.S3_ENDPOINT);
  return env.S3_FORCE_PATH_STYLE ? endpoint.origin : `${endpoint.protocol}//${env.S3_BUCKET}.${endpoint.host}`;
}

function contentSecurityPolicy(nonce: string, dev: boolean, realtime: string, storage: string): string {
  const realtimeWs = realtime.replace(/^http/, "ws");
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // Radix and next/font set inline styles; styles can't run code.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${realtime} ${realtimeWs} ${storage}${dev ? " ws:" : ""}`,
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
  ].join("; ");
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = SESSION_COOKIES.some((name) => request.cookies.has(name));

  if (!hasSession && !isPublic(pathname)) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }

  const env = serverEnv();
  const dev = env.NODE_ENV !== "production";
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = contentSecurityPolicy(nonce, dev, new URL(env.NEXT_PUBLIC_REALTIME_URL).origin, storageOrigin(env));
  const requestId = crypto.randomUUID();

  const requestHeaders = new Headers(request.headers);
  // Next.js reads the nonce from the request's CSP header and adds it to its own scripts.
  requestHeaders.set("content-security-policy", csp);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("x-request-id", requestId);
  // For the audit trail of support sessions (MODULES A); always overwritten, never trusted from the client.
  requestHeaders.set("x-dmhr-path", pathname);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", csp);
  response.headers.set("x-request-id", requestId);
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  response.headers.set("x-frame-options", "DENY");
  // Location: web check-in asks for it on this origin only (D49).
  response.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(self)");
  if (!dev) response.headers.set("strict-transport-security", "max-age=63072000; includeSubDomains; preload");
  return response;
}

export const config = {
  // Skip static assets and the auth/health APIs (they set their own headers and need no redirect).
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico|api/).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
