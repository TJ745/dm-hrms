import { NextResponse } from "next/server";
import { serverEnv } from "@/env";
import { confirmMoyasarReturn } from "@/server/dal/payments";
import { DomainError } from "@/server/result";
import { sameOriginPath } from "@/server/return-path";
import { getSession } from "@/server/session";

/**
 * Where Moyasar sends the payer back (D88), with ?id=<payment>. The payment is confirmed with
 * Moyasar server-side; the return address is in the path so Moyasar's own query can't clash.
 */
export async function GET(request: Request, { params }: RouteContext<"/pay/moyasar/[ref]/done/[ret]">) {
  const { ref, ret } = await params;
  const app = serverEnv().APP_URL;
  const s = await getSession();
  if (!s) return NextResponse.redirect(new URL("/login", app));
  const paymentId = new URL(request.url).searchParams.get("id") ?? "";
  let back = "/select-tenant";
  try {
    back = sameOriginPath(Buffer.from(ret, "base64url").toString("utf8"));
  } catch {
    // keep the default
  }
  try {
    const outcome = await confirmMoyasarReturn(ref, paymentId, s.user.id);
    if (outcome !== "completed") {
      const retry = new URL(`/pay/moyasar/${ref}`, app);
      retry.searchParams.set("return", back);
      retry.searchParams.set("status", outcome);
      return NextResponse.redirect(retry, 303);
    }
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: 404 });
    throw error;
  }
  return NextResponse.redirect(new URL(back, app), 303);
}
