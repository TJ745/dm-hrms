import { isLocale } from "@dmhr/i18n";
import { NextResponse } from "next/server";
import { getLocale } from "next-intl/server";
import { exportDataset, isDatasetCode } from "@/server/dal/export";
import { appDb } from "@/server/db";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** One dataset as an Excel workbook (MODULES A). The export is recorded in the audit log. */
export async function GET(_req: Request, { params }: RouteContext<"/[tenantSlug]/export/[dataset]">) {
  const { tenantSlug, dataset } = await params;
  if (!isDatasetCode(dataset)) return new NextResponse(null, { status: 404 });
  const raw = await getLocale();
  try {
    const ctx = await actionContext(tenantSlug);
    const { filename, body } = await exportDataset(appDb(), ctx, dataset, isLocale(raw) ? raw : "ar");
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, "")}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
