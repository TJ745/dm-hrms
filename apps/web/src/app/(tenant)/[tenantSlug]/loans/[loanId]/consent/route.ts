import { uuid } from "@dmhr/validation";
import { NextResponse } from "next/server";
import { loanConsentUrl } from "@/server/dal/loans/loans";
import { appDb } from "@/server/db";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** The employee's signed consent to an over-cap installment (D59), for those who may read the loan. */
export async function GET(_req: Request, { params }: RouteContext<"/[tenantSlug]/loans/[loanId]/consent">) {
  const { tenantSlug, loanId } = await params;
  if (!uuid.safeParse(loanId).success) return new NextResponse(null, { status: 404 });
  try {
    const ctx = await actionContext(tenantSlug);
    const url = await loanConsentUrl(appDb(), ctx, loanId);
    return NextResponse.redirect(url, { status: 303, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
