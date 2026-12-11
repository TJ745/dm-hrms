import { uuid } from "@dmhr/validation";
import { NextResponse } from "next/server";
import { statementLink } from "@/server/dal/settlements/settlements";
import { appDb } from "@/server/db";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** A settlement statement PDF: a short-lived signed link, issued after the check (own, or settlement.view). */
export async function GET(
  _req: Request,
  { params }: RouteContext<"/[tenantSlug]/settlements/[settlementId]/statement">,
) {
  const { tenantSlug, settlementId } = await params;
  if (!uuid.safeParse(settlementId).success) return new NextResponse(null, { status: 404 });
  try {
    const ctx = await actionContext(tenantSlug);
    const url = await statementLink(appDb(), ctx, settlementId);
    return NextResponse.redirect(url, { status: 303, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
