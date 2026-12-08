import { CLIENT_IP_HEADER, resolveClientIp } from "@dmhr/auth";
import { toNextJsHandler } from "@dmhr/auth/next";
import { serverEnv } from "@/env";
import { auth } from "@/server/auth";

// BetterAuth's HTTP endpoints (API_AND_SERVER_ACTIONS §5.1). The web UI signs in through
// Server Actions; these serve session reads and, later, the mobile app. Rate limited by
// BetterAuth with database storage, and unused flows are disabled in @dmhr/auth.
const handler = () => toNextJsHandler(auth());

/** BetterAuth reads the client address from one header, which only we set (see @dmhr/auth). */
function withClientIp(request: Request): Request {
  const headers = new Headers(request.headers);
  const ip = resolveClientIp(headers, serverEnv().TRUSTED_PROXY_HOPS);
  if (ip) headers.set(CLIENT_IP_HEADER, ip);
  else headers.delete(CLIENT_IP_HEADER);
  return new Request(request, { headers });
}

export async function GET(request: Request) {
  return handler().GET(withClientIp(request));
}

export async function POST(request: Request) {
  return handler().POST(withClientIp(request));
}
