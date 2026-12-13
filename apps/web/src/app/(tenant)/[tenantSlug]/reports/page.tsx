import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { labelOf, reportByCode } from "@dmhr/reports";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { usable } from "@/server/context";
import { mayExport, myExports, reportCatalogue } from "@/server/dal/reports";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("reports"))("title") };
}

const STATUS_VARIANT = {
  queued: "info",
  running: "info",
  ready: "success",
  failed: "danger",
  expired: "neutral",
} as const;

/** The report catalogue (MODULES Q) and the member's recent exports (D79). */
export default async function ReportsPage({ params }: PageProps<"/[tenantSlug]/reports">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const catalogue = reportCatalogue(ctx);
  const dashboard = usable(ctx, "report.analytics.view");
  if (catalogue.length === 0 && !dashboard) notFound();
  const exports = mayExport(ctx) ? await pageRead(myExports(appDb(), ctx)) : [];
  const t = await getTranslations("reports");
  const locale = (await getLocale()) === "ar" ? "ar" : "en";
  const base = `/${ctx.tenantSlug}/reports`;
  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          dashboard ? (
            <Button asChild>
              <Link href={`${base}/analytics`}>{t("analytics.open")}</Link>
            </Button>
          ) : null
        }
      />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {catalogue.map((g) => (
          <section key={g.area} aria-labelledby={`area-${g.area}`} className="rounded-lg border bg-card p-4">
            <h2 id={`area-${g.area}`} className="mb-2 font-semibold">
              {t(`areas.${g.area}`)}
            </h2>
            <ul className="flex flex-col gap-1">
              {g.reports.map((r) => (
                <li key={r.code}>
                  <Link className="text-primary underline-offset-4 hover:underline" href={`${base}/${r.code}`}>
                    {labelOf(r.title, locale)}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {mayExport(ctx) ? (
        <section aria-labelledby="my-exports" className="flex flex-col gap-3">
          <h2 id="my-exports" className="text-lg font-semibold">
            {t("exports.title")}
          </h2>
          <p className="text-muted-foreground">{t("exports.hint")}</p>
          {exports.length === 0 ? (
            <EmptyState title={t("exports.empty")} />
          ) : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("exports.report")}</TableHead>
                    <TableHead>{t("exports.format")}</TableHead>
                    <TableHead>{t("exports.requested")}</TableHead>
                    <TableHead>{t("exports.status")}</TableHead>
                    <TableHead className="text-end">{t("exports.rows")}</TableHead>
                    <TableHead>
                      <span className="sr-only">{t("exports.download")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {exports.map((e) => {
                    const def = reportByCode(e.code);
                    return (
                      <TableRow key={e.id}>
                        <TableCell>{def ? labelOf(def.title, locale) : e.code}</TableCell>
                        <TableCell>{t(`formats.${e.format}`)}</TableCell>
                        <TableCell>
                          <DateTime value={e.createdAt} />
                        </TableCell>
                        <TableCell>
                          <Badge variant={STATUS_VARIANT[e.status]}>{t(`exports.statuses.${e.status}`)}</Badge>
                        </TableCell>
                        <TableCell className="text-end tabular">{e.rowCount ?? ""}</TableCell>
                        <TableCell>
                          {e.status === "ready" ? (
                            <a
                              className="text-primary underline-offset-4 hover:underline"
                              href={`${base}/exports/${e.id}`}
                            >
                              {t("exports.download")}
                            </a>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </section>
      ) : null}
    </>
  );
}
