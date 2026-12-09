import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { IMPORT_COLUMNS, importTemplate } from "@/server/dal/employees/import";
import { DomainError, httpStatusOf } from "@/server/result";
import { actionContext } from "@/server/tenant-context";

/** The employee import template (MODULES E): column keys, and a bilingual guide to each column. */
export async function GET(_req: Request, { params }: RouteContext<"/[tenantSlug]/employees/import/template">) {
  const { tenantSlug } = await params;
  try {
    const ctx = await actionContext(tenantSlug);
    const [ar, en] = await Promise.all([
      getTranslations({ locale: "ar", namespace: "employees.import.columns" }),
      getTranslations({ locale: "en", namespace: "employees.import.columns" }),
    ]);
    const hint = (t: typeof ar, column: string) => (t.has(`${column}.hint`) ? t(`${column}.hint`) : "");
    const body = await importTemplate(
      ctx,
      IMPORT_COLUMNS.map((column) => ({
        column,
        labelAr: ar(`${column}.label`),
        labelEn: en(`${column}.label`),
        hintAr: hint(ar, column),
        hintEn: hint(en, column),
      })),
    );
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="employees-import-template.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof DomainError) return new NextResponse(null, { status: httpStatusOf(error) });
    throw error;
  }
}
