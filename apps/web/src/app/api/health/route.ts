import { connection } from "next/server";
import { appDb } from "@/server/db";

// Liveness and database check for the container platform and uptime monitoring.
// Reveals no versions or configuration.
export async function GET() {
  await connection();
  const started = performance.now();
  try {
    await appDb().$queryRaw`SELECT 1`;
    return Response.json({ status: "ok", database: "ok", latencyMs: Math.round(performance.now() - started) });
  } catch {
    return Response.json({ status: "degraded", database: "unreachable" }, { status: 503 });
  }
}
