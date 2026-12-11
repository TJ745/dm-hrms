import { uuid } from "@dmhr/validation";
import { NextResponse } from "next/server";
import { payslipPdfUrl } from "@/server/dal/payroll/payslips";
import { appDb } from "@/server/db";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** A payslip PDF: a short-lived signed link, issued after the check (own and published, or payroll.view). */
export async function GET(_req: Request, { params }: RouteContext<"/[tenantSlug]/payroll/payslips/[payslipId]/pdf">) {
  const { tenantSlug, payslipId } = await params;
  if (!uuid.safeParse(payslipId).success) return new NextResponse(null, { status: 404 });
  try {
    const ctx = await actionContext(tenantSlug);
    const url = await payslipPdfUrl(appDb(), ctx, payslipId);
    return NextResponse.redirect(url, { status: 303, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
