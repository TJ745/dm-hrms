import { connection } from "next/server";
import { opsAuthorized, opsHealth } from "@/server/dal/ops-health";

// Background-work health for uptime monitoring (D89): 200 when healthy, 503 with the problem
// codes otherwise. Needs OPS_HEALTH_TOKEN; without it the route doesn't exist.
export async function GET(request: Request) {
  await connection();
  if (!opsAuthorized(request)) return new Response(null, { status: 404 });
  try {
    const health = await opsHealth();
    return Response.json(health, {
      status: health.status === "ok" ? 200 : 503,
      headers: { "cache-control": "no-store" },
    });
  } catch {
    return Response.json({ status: "degraded", problems: ["database_unreachable"] }, { status: 503 });
  }
}
