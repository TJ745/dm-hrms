import { POST as forward } from "@sentry/nextjs/tunnel";
import { serverEnv } from "@/env";

/**
 * The browser's Sentry tunnel (D89): envelopes for our own DSN only, forwarded without the
 * request's cookies or headers. Without SENTRY_DSN the route doesn't exist.
 */
export async function POST(request: Request): Promise<Response> {
  if (!serverEnv().SENTRY_DSN) return new Response(null, { status: 404 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 1_000_000) return new Response(null, { status: 413 });
  return forward(request);
}
