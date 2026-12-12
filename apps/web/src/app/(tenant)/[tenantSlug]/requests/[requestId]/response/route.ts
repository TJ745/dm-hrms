import { uuid } from "@dmhr/validation";
import { NextResponse } from "next/server";
import { hrResponseLink } from "@/server/dal/engagement/hr-requests";
import { appDb } from "@/server/db";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** HR's response document (D66), for the employee who asked and HR; each opening is audited. */
export async function GET(req: Request, { params }: RouteContext<"/[tenantSlug]/requests/[requestId]/response">) {
  const { tenantSlug, requestId } = await params;
  if (!uuid.safeParse(requestId).success) return new NextResponse(null, { status: 404 });
  const disposition = new URL(req.url).searchParams.get("download") === "1" ? "attachment" : "inline";
  try {
    const ctx = await actionContext(tenantSlug);
    const { url } = await hrResponseLink(appDb(), ctx, { requestId, disposition });
    return NextResponse.redirect(url, { status: 303, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
