import { NextResponse } from "next/server";
import { inputTemplate } from "@/server/dal/payroll/inputs";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** The variable-input import template (MODULES J): column keys and a bilingual guide. */
export async function GET(_req: Request, { params }: RouteContext<"/[tenantSlug]/payroll/inputs/template">) {
  const { tenantSlug } = await params;
  try {
    const ctx = await actionContext(tenantSlug);
    const body = await inputTemplate(ctx);
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="payroll-inputs.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
