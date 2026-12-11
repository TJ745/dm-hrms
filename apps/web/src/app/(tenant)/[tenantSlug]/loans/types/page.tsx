import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { loanTypeCompanies } from "@/server/dal/loans/loans";
import { listLoanTypes } from "@/server/dal/loans/types";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyPicker } from "../../leave/company-picker";
import { pickCompany } from "../../payroll/parts";
import { CreateLoanTypeDialog, EditLoanTypeDialog } from "../loan-forms";
import { loanTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("loans.types"))("title") };
}

/** A company's loan and advance types (MODULES K). */
export default async function LoanTypesPage({ params, searchParams }: PageProps<"/[tenantSlug]/loans/types">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!loanTabs(ctx).types) notFound();
  const db = appDb();
  const t = await getTranslations("loans.types");
  const companies = await pageRead(loanTypeCompanies(db, ctx));
  if (companies.length === 0) return <EmptyState title={t("noCompany")} />;
  const companyId = pickCompany((await searchParams).companyId, companies);
  const types = await pageRead(listLoanTypes(db, ctx, companyId));
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CompanyPicker
          companies={companies.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn }))}
          current={companyId}
          href={(id) => `/${slug}/loans/types?companyId=${id}`}
          label={t("companies")}
        />
        <CreateLoanTypeDialog slug={slug} companyId={companyId} />
      </div>
      {types.length === 0 ? (
        <EmptyState title={t("empty")} body={t("emptyBody")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("name")}</TableHead>
                <TableHead>{t("kind")}</TableHead>
                <TableHead>{t("rules")}</TableHead>
                <TableHead>{t("capPolicy")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {types.map((lt) => {
                const label = ar ? lt.nameAr : lt.nameEn;
                return (
                  <TableRow key={lt.id} className="align-top">
                    <TableCell>
                      {label}
                      <bdi className="block font-mono text-caption text-muted-foreground">{lt.code}</bdi>
                    </TableCell>
                    <TableCell>{t(`kinds.${lt.kind}`)}</TableCell>
                    <TableCell>
                      <ul>
                        {lt.maxAmount ? <li>{t("rule.maxAmount", { amount: f.money(lt.maxAmount) })}</li> : null}
                        {lt.maxSalaryMultiple ? (
                          <li>{t("rule.multiple", { multiple: f.number(Number(lt.maxSalaryMultiple)) })}</li>
                        ) : null}
                        <li>{t("rule.installments", { count: lt.maxInstallments })}</li>
                        {lt.minServiceMonths ? <li>{t("rule.service", { months: lt.minServiceMonths })}</li> : null}
                        <li>{t("rule.concurrent", { count: lt.maxConcurrent })}</li>
                      </ul>
                    </TableCell>
                    <TableCell>{t(`capPolicies.${lt.capPolicy}`)}</TableCell>
                    <TableCell>
                      <Badge variant={lt.active ? "success" : "neutral"}>
                        {lt.active ? t("active") : t("inactive")}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-end">
                      <EditLoanTypeDialog slug={slug} type={lt} label={label} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
