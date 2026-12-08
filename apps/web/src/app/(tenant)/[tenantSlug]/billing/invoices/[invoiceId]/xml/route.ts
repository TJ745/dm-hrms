import { invoiceIdInput } from "@dmhr/validation";
import { NextResponse } from "next/server";
import { invoiceXml } from "@/server/dal/billing";
import { appDb } from "@/server/db";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** The cleared e-invoice XML (UBL 2.1, as ZATCA stamped it): the legal invoice (D35). */
export async function GET(_req: Request, { params }: RouteContext<"/[tenantSlug]/billing/invoices/[invoiceId]/xml">) {
  const { tenantSlug, invoiceId } = await params;
  const parsed = invoiceIdInput.safeParse({ invoiceId });
  if (!parsed.success) return new NextResponse(null, { status: 404 });
  try {
    const ctx = await actionContext(tenantSlug);
    const { number, xml } = await invoiceXml(appDb(), ctx, parsed.data.invoiceId);
    return new NextResponse(xml, {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="${number.replace(/[^A-Za-z0-9-]/g, "")}.xml"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
