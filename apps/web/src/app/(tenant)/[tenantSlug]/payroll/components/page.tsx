import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { WAGE_BASE_FLAGS } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows } from "@/server/context";
import { listComponents, payrollCompanyOptions } from "@/server/dal/payroll/setup";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyPicker } from "../../leave/company-picker";
import { pickCompany } from "../parts";
import { CreateComponentDialog, EditComponentDialog } from "../payroll-forms";
import { payrollTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("payroll"))("components.title") };
}

/** A company's salary components and the wage bases they count in (CALCULATIONS §1.2). */
export default async function PayrollComponentsPage({
  params,
  searchParams,
}: PageProps<"/[tenantSlug]/payroll/components">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!payrollTabs(ctx).components) notFound();
  const db = appDb();
  const t = await getTranslations("payroll.components");
  const companies = await pageRead(payrollCompanyOptions(db, ctx));
  if (companies.length === 0) return <EmptyState title={t("noCompany")} />;
  const companyId = pickCompany((await searchParams).companyId, companies);
  const rows = await pageRead(listComponents(db, ctx, companyId));
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const canManage = allows(ctx, "payroll.setup.manage");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CompanyPicker
          companies={companies.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn }))}
          current={companyId}
          href={(id) => `/${slug}/payroll/components?companyId=${id}`}
          label={t("companies")}
        />
        {canManage ? <CreateComponentDialog slug={slug} companyId={companyId} /> : null}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("name")}</TableHead>
              <TableHead>{t("kind")}</TableHead>
              <TableHead>{t("bases")}</TableHead>
              <TableHead>{t("status")}</TableHead>
              {canManage ? (
                <TableHead>
                  <span className="sr-only">{t("actions")}</span>
                </TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((c) => {
              const label = ar ? c.nameAr : c.nameEn;
              return (
                <TableRow key={c.id} className="align-top">
                  <TableCell>
                    {label}
                    <bdi className="block font-mono text-caption text-muted-foreground">{c.code}</bdi>
                  </TableCell>
                  <TableCell>
                    {t(`kinds.${c.kind}`)}
                    <span className="block text-caption text-muted-foreground">{t(`natures.${c.nature}`)}</span>
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-wrap gap-1">
                      {WAGE_BASE_FLAGS.filter((flag) => c[flag]).map((flag) => (
                        <Badge key={flag} variant="neutral">
                          {t(`flags.${flag}`)}
                        </Badge>
                      ))}
                      {c.prorate ? <Badge variant="info">{t("prorate")}</Badge> : null}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={c.active ? "success" : "neutral"}>{c.active ? t("active") : t("inactive")}</Badge>
                  </TableCell>
                  {canManage ? (
                    <TableCell className="text-end">
                      <EditComponentDialog slug={slug} component={c} label={label} />
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
