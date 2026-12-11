import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { liabilityReport } from "@/server/dal/settlements/settlements";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { calendarDay } from "../parts";
import { settlementTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settlements.liability"))("title") };
}

/**
 * Accrued end-of-service liability (MODULES L): what the employees in reach would be owed if
 * their contracts ended today, by company and department, under each company's active rules.
 */
export default async function LiabilityPage({ params }: PageProps<"/[tenantSlug]/settlements/liability">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!settlementTabs(ctx).liability) notFound();
  const report = await pageRead(liabilityReport(appDb(), ctx));
  const t = await getTranslations("settlements.liability");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  return (
    <div className="flex flex-col gap-3">
      <h2 id="liability" className="text-h3 font-semibold">
        {t("heading", { date: f.date(calendarDay(report.asOf)) })}
      </h2>
      <p className="text-muted-foreground">{t("hint")}</p>
      {report.rows.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table aria-labelledby="liability">
            <TableHeader>
              <TableRow>
                <TableHead>{t("company")}</TableHead>
                <TableHead>{t("department")}</TableHead>
                <TableHead className="text-end">{t("employees")}</TableHead>
                <TableHead className="text-end">{t("withoutSalary")}</TableHead>
                <TableHead className="text-end">{t("amount")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((r) => (
                <TableRow key={`${r.companyId}:${r.departmentId}`}>
                  <TableCell>{ar ? r.companyNameAr : r.companyNameEn}</TableCell>
                  <TableCell>{ar ? r.departmentNameAr : r.departmentNameEn}</TableCell>
                  <TableCell className="text-end tabular">{f.number(r.employees)}</TableCell>
                  <TableCell className="text-end tabular">{f.number(r.withoutSalary)}</TableCell>
                  <TableCell className="text-end tabular">{f.money(r.liability)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="font-semibold">{t("total")}</TableCell>
                <TableCell />
                <TableCell />
                <TableCell />
                <TableCell className="text-end font-semibold tabular">{f.money(report.total)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      )}
    </div>
  );
}
