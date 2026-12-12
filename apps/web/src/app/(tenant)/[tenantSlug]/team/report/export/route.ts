import { isLocale } from "@dmhr/i18n";
import { teamReportQuery } from "@dmhr/validation";
import { NextResponse } from "next/server";
import { getLocale, getTranslations } from "next-intl/server";
import { teamReportWorkbook } from "@/server/dal/engagement/team";
import { appDb } from "@/server/db";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** The team report as an Excel workbook (D68); the export is recorded in the audit log. */
export async function GET(req: Request, { params }: RouteContext<"/[tenantSlug]/team/report/export">) {
  const { tenantSlug } = await params;
  const sp = new URL(req.url).searchParams;
  const query = teamReportQuery.safeParse({ from: sp.get("from"), to: sp.get("to") });
  if (!query.success) return new NextResponse(null, { status: 400 });
  const raw = await getLocale();
  const lang = isLocale(raw) ? raw : "ar";
  const t = await getTranslations({ locale: lang, namespace: "team.report" });
  try {
    const ctx = await actionContext(tenantSlug);
    const { filename, body } = await teamReportWorkbook(appDb(), ctx, query.data, lang, {
      number: t("number"),
      name: t("employee"),
      present: t("present"),
      late: t("late"),
      absent: t("absent"),
      overtime: t("overtime"),
    });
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
