import { uuid } from "@dmhr/validation";
import { NextResponse } from "next/server";
import { exportLink } from "@/server/dal/reports";
import { appDb } from "@/server/db";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** A report export file: the member's own, ready and unexpired; a short-lived signed link (D79), audited. */
export async function GET(_req: Request, { params }: RouteContext<"/[tenantSlug]/reports/exports/[exportId]">) {
  const { tenantSlug, exportId } = await params;
  if (!uuid.safeParse(exportId).success) return new NextResponse(null, { status: 404 });
  try {
    const ctx = await actionContext(tenantSlug);
    const url = await exportLink(appDb(), ctx, exportId);
    return NextResponse.redirect(url, { status: 303, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
