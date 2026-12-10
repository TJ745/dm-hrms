import { NextResponse } from "next/server";
import { openingTemplate } from "@/server/dal/leave/balances";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** The opening-balance template (MODULES I): the three column keys and a bilingual guide. */
export async function GET(_req: Request, { params }: RouteContext<"/[tenantSlug]/leave/opening/template">) {
  const { tenantSlug } = await params;
  try {
    const ctx = await actionContext(tenantSlug);
    const body = await openingTemplate(ctx);
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="leave-opening-balances.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
