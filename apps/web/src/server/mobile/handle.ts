import "server-only";
import { DomainError } from "../result";
import { consume } from "../rate-limit";
import { appDb } from "../db";
import {
  MOBILE_CLIENT_HEADER,
  MOBILE_CLIENT_VALUE,
  type SessionResolver,
  clientIp,
  errorResponse,
  json,
  mobileTenantContext,
  readBody,
  sessionFromRequest,
  unexpected,
} from "./http";
import { match } from "./routes";

/**
 * One mobile API request: the client header, the session, the route, the tenant context, the
 * DAL call, and the `{ data }` or `{ error }` answer (API_AND_SERVER_ACTIONS §5.2).
 * `resolveSession` is replaceable in tests.
 */
export async function handleMobile(
  req: Request,
  segments: readonly string[],
  resolveSession: SessionResolver = sessionFromRequest,
): Promise<Response> {
  const path = `/${segments.join("/")}`;
  try {
    if (req.headers.get(MOBILE_CLIENT_HEADER) !== MOBILE_CLIENT_VALUE) throw new DomainError("FORBIDDEN");
    const found = match(req.method, segments);
    if (!found) throw new DomainError("NOT_FOUND");
    const session = await resolveSession(req);
    if (!session) throw new DomainError("UNAUTHENTICATED");
    // ARCHITECTURE §16: the mobile API is limited per user, like the realtime tickets.
    await consume(appDb(), "mobileApiPerUser", session.userId);
    const body = await readBody(req);
    const { route, params, slug } = found;
    const ip = clientIp(req);
    let data: unknown;
    if (route.tenant) {
      const ctx = await mobileTenantContext(req, session, slug!, ip);
      // PRD §12.1: and per tenant (the tenant the server resolved, never the client's word), so
      // one tenant can't take the shared capacity of the others.
      await consume(appDb(), "mobileApiPerTenant", ctx.tenantId);
      data = await route.handler({
        userId: session.userId,
        req,
        params,
        body,
        ctx,
        query: new URL(req.url).searchParams,
        ip,
      });
    } else {
      data = await route.handler({ userId: session.userId, req, params, body });
    }
    return json(data ?? null);
  } catch (error) {
    if (error instanceof DomainError) return errorResponse(error);
    return unexpected(error, path);
  }
}
