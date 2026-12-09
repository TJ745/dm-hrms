import { NextResponse } from "next/server";
import { kioskDisplayToken } from "@/server/dal/attendance/kiosk";

/**
 * The kiosk display's current QR token (D49). The paired device sends its credential as a
 * Bearer token; nothing is cached, and an unknown or unpaired credential gets 401.
 */
export async function GET(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const credential = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const result = credential ? await kioskDisplayToken(credential) : null;
  const headers = { "cache-control": "no-store" };
  if (!result) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers });
  return NextResponse.json(result, { headers });
}
