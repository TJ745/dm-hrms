import { invoiceIdInput } from "@dmhr/validation";
import { NextResponse } from "next/server";
import { invoicePdfUrl } from "@/server/dal/billing";
import { appDb } from "@/server/db";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** An invoice PDF: a 60-second signed link, issued after the permission check (ADR-0011). */
export async function GET(_req: Request, { params }: RouteContext<"/[tenantSlug]/billing/invoices/[invoiceId]/pdf">) {
  const { tenantSlug, invoiceId } = await params;
  const parsed = invoiceIdInput.safeParse({ invoiceId });
  if (!parsed.success) return new NextResponse(null, { status: 404 });
  try {
    const ctx = await actionContext(tenantSlug);
    const url = await invoicePdfUrl(appDb(), ctx, parsed.data.invoiceId);
    return NextResponse.redirect(url, { status: 303, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
