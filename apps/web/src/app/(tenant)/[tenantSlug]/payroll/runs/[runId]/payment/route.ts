import { runIdInput } from "@dmhr/validation";
import { NextResponse } from "next/server";
import { paymentExport } from "@/server/dal/payroll/runs";
import { appDb } from "@/server/db";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** A locked run's net pay with bank accounts, as CSV for the bank transfer (D60). Audited. */
export async function GET(_req: Request, { params }: RouteContext<"/[tenantSlug]/payroll/runs/[runId]/payment">) {
  const { tenantSlug, runId } = await params;
  const parsed = runIdInput.safeParse({ runId });
  if (!parsed.success) return new NextResponse(null, { status: 404 });
  try {
    const ctx = await actionContext(tenantSlug);
    const { filename, body } = await paymentExport(appDb(), ctx, parsed.data.runId);
    return new NextResponse(body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, "")}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
