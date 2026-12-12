import { Button } from "@dmhr/ui/components/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { addDays } from "@dmhr/business-logic";
import { teamReportQuery } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/page-header";
import { usable } from "@/server/context";
import { todayOf } from "@/server/dal/employees/access";
import { teamReport } from "@/server/dal/engagement/team";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("team.report"))("title") };
}

/** The team report (D68): attendance, overtime and leave per team member over a range. */
export default async function TeamReportPage({ params, searchParams }: PageProps<"/[tenantSlug]/team/report">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!usable(ctx, "team.report.view")) notFound();
  const sp = await searchParams;
  const today = todayOf(ctx);
  const fallback = { from: `${today.slice(0, 7)}-01`, to: today };
  const parsed = teamReportQuery.safeParse({ from: sp.from ?? fallback.from, to: sp.to ?? fallback.to });
  const query = parsed.success ? parsed.data : fallback;
  const report = await pageRead(teamReport(appDb(), ctx, query));
  const t = await getTranslations("team.report");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/team`}>
        {t("back")}
      </Link>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          report.rows.length > 0 ? (
            <Button asChild variant="outline">
              <a href={`/${slug}/team/report/export?from=${query.from}&to=${query.to}`}>{t("excel")}</a>
            </Button>
          ) : null
        }
      />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t("from")}</span>
          <input
            type="date"
            name="from"
            dir="ltr"
            defaultValue={query.from}
            className="h-9 rounded-md border bg-background px-2"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t("to")}</span>
          <input
            type="date"
            name="to"
            dir="ltr"
            defaultValue={query.to}
            max={addDays(today, 366)}
            className="h-9 rounded-md border bg-background px-2"
          />
        </label>
        <Button type="submit">{t("show")}</Button>
      </form>
      {!parsed.success ? (
        <p role="alert" className="text-danger">
          {t("rangeError", { days: 92 })}
        </p>
      ) : null}
      {report.rows.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("employee")}</TableHead>
                <TableHead className="text-end">{t("present")}</TableHead>
                <TableHead className="text-end">{t("late")}</TableHead>
                <TableHead className="text-end">{t("absent")}</TableHead>
                <TableHead className="text-end">{t("overtime")}</TableHead>
                {report.leaveTypes.map((lt) => (
                  <TableHead key={lt.id} className="text-end">
                    {ar ? lt.nameAr : lt.nameEn}
                    {lt.unit === "hour" ? ` (${t("hours")})` : ""}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((r) => (
                <TableRow key={r.employeeId}>
                  <TableCell>
                    {ar ? r.nameAr : r.nameEn}
                    <bdi className="block font-mono text-caption text-muted-foreground">{r.employeeNumber}</bdi>
                  </TableCell>
                  <TableCell className="text-end tabular">{f.number(r.daysPresent)}</TableCell>
                  <TableCell className="text-end tabular">{f.number(r.daysLate)}</TableCell>
                  <TableCell className="text-end tabular">{f.number(r.daysAbsent)}</TableCell>
                  <TableCell className="text-end tabular">{f.number(r.overtimeHours)}</TableCell>
                  {report.leaveTypes.map((lt) => (
                    <TableCell key={lt.id} className="text-end tabular">
                      {f.number(r.leave[lt.id] ?? 0)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
