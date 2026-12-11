import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { listAdjustments } from "@/server/dal/payroll/adjustments";
import { runCompanies } from "@/server/dal/payroll/runs";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyPicker } from "../../leave/company-picker";
import { StatusBadge, pickCompany, pickPeriod } from "../parts";
import { PeriodPicker } from "../period-picker";
import { payrollTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("payroll"))("adjustments.title") };
}

/** Adjustments paid in a month (CALCULATIONS §7.2): requested from an employee's pay tab. */
export default async function PayrollAdjustmentsPage({
  params,
  searchParams,
}: PageProps<"/[tenantSlug]/payroll/adjustments">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!payrollTabs(ctx).adjustments) notFound();
  const db = appDb();
  const t = await getTranslations("payroll.adjustments");
  const companies = await pageRead(runCompanies(db, ctx));
  if (companies.length === 0) return <EmptyState title={t("noCompany")} />;
  const sp = await searchParams;
  const companyId = pickCompany(sp.companyId, companies);
  const period = pickPeriod(sp.period, ctx);
  const rows = await pageRead(listAdjustments(db, ctx, { companyId, period }));
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  return (
    <div className="flex flex-col gap-4">
      <CompanyPicker
        companies={companies.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn }))}
        current={companyId}
        href={(id) => `/${slug}/payroll/adjustments?companyId=${id}&period=${period}`}
        label={t("companies")}
      />
      <PeriodPicker action={`/${slug}/payroll/adjustments`} period={period} hidden={{ companyId }} />
      <p className="text-muted-foreground">{t("hint")}</p>
      {rows.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("employee")}</TableHead>
                <TableHead>{t("component")}</TableHead>
                <TableHead className="text-end">{t("amount")}</TableHead>
                <TableHead>{t("reason")}</TableHead>
                <TableHead>{t("status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} className="align-top">
                  <TableCell>
                    <Link
                      className="underline-offset-4 hover:underline"
                      href={`/${slug}/employees/${r.employeeId}/pay`}
                    >
                      {ar ? r.nameAr : r.nameEn}
                    </Link>
                    <bdi className="block font-mono text-caption text-muted-foreground">{r.employeeNumber}</bdi>
                  </TableCell>
                  <TableCell>
                    {ar ? r.componentNameAr : r.componentNameEn}
                    <span className="block text-caption text-muted-foreground">{t(`kinds.${r.kind}`)}</span>
                  </TableCell>
                  <TableCell className="text-end tabular">{f.money(r.amount)}</TableCell>
                  <TableCell>{r.reason}</TableCell>
                  <TableCell>
                    {r.workflowInstanceId ? (
                      <Link href={`/${slug}/approvals/${r.workflowInstanceId}`}>
                        <StatusBadge status={r.status} ns="payroll.adjustments.statuses" />
                      </Link>
                    ) : (
                      <StatusBadge status={r.status} ns="payroll.adjustments.statuses" />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
