import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows } from "@/server/context";
import { todayOf } from "@/server/dal/employees/access";
import { getSiScheme, payrollCompanyOptions } from "@/server/dal/payroll/setup";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyPicker } from "../../leave/company-picker";
import { pickCompany } from "../parts";
import { AddSiRateDialog, AddSiVersionDialog, EndSiRateDialog } from "../payroll-forms";
import { payrollTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("payroll"))("si.title") };
}

/**
 * The company's social-insurance scheme (D17; CALCULATIONS §8): the contributory wage's ceiling
 * and floor from a date, and the rates by branch, nationality and registration cohort. Rates are
 * changed by adding a row from a date and ending the old one, so past runs keep what they used.
 */
export default async function SocialInsurancePage({
  params,
  searchParams,
}: PageProps<"/[tenantSlug]/payroll/social-insurance">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!payrollTabs(ctx).socialInsurance) notFound();
  const db = appDb();
  const t = await getTranslations("payroll.si");
  const companies = await pageRead(payrollCompanyOptions(db, ctx));
  if (companies.length === 0) return <EmptyState title={t("noCompany")} />;
  const companyId = pickCompany((await searchParams).companyId, companies);
  const scheme = await pageRead(getSiScheme(db, ctx, companyId));
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  const today = todayOf(ctx);
  const canManage = allows(ctx, "payroll.setup.manage");
  return (
    <div className="flex flex-col gap-6">
      <CompanyPicker
        companies={companies.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn }))}
        current={companyId}
        href={(id) => `/${slug}/payroll/social-insurance?companyId=${id}`}
        label={t("companies")}
      />
      {!scheme ? (
        <EmptyState title={t("none")} />
      ) : (
        <>
          <p className="text-muted-foreground">{t("verify")}</p>
          <section aria-labelledby="si-versions" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 id="si-versions" className="text-h3 font-semibold">
                {t("versions")}
              </h2>
              {canManage ? <AddSiVersionDialog slug={slug} schemeId={scheme.id} today={today} /> : null}
            </div>
            <div className="overflow-x-auto rounded-lg border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("effectiveFrom")}</TableHead>
                    <TableHead className="text-end">{t("ceiling")}</TableHead>
                    <TableHead className="text-end">{t("floor")}</TableHead>
                    <TableHead>{t("prorate")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {scheme.versions.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell className="tabular">{v.effectiveFrom}</TableCell>
                      <TableCell className="text-end tabular">{f.money(v.ceiling)}</TableCell>
                      <TableCell className="text-end tabular">{f.money(v.floor)}</TableCell>
                      <TableCell>{v.prorate ? t("yes") : t("no")}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>
          <section aria-labelledby="si-rates" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 id="si-rates" className="text-h3 font-semibold">
                {t("rates")}
              </h2>
              {canManage ? <AddSiRateDialog slug={slug} schemeId={scheme.id} today={today} /> : null}
            </div>
            <div className="overflow-x-auto rounded-lg border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("branch")}</TableHead>
                    <TableHead>{t("group")}</TableHead>
                    <TableHead>{t("cohort")}</TableHead>
                    <TableHead className="text-end">{t("employeeRate")}</TableHead>
                    <TableHead className="text-end">{t("employerRate")}</TableHead>
                    <TableHead>{t("effective")}</TableHead>
                    {canManage ? (
                      <TableHead>
                        <span className="sr-only">{t("actions")}</span>
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {scheme.rates.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <bdi className="font-mono">{r.branchCode}</bdi>
                      </TableCell>
                      <TableCell>{t(`groups.${r.nationalityGroup}`)}</TableCell>
                      <TableCell className="tabular">
                        {r.cohortFrom || r.cohortTo ? `${r.cohortFrom ?? "…"} – ${r.cohortTo ?? "…"}` : t("anyCohort")}
                      </TableCell>
                      <TableCell className="text-end tabular">{f.number(Number(r.employeeRate))}%</TableCell>
                      <TableCell className="text-end tabular">{f.number(Number(r.employerRate))}%</TableCell>
                      <TableCell className="tabular">
                        {r.effectiveFrom} – {r.effectiveTo ?? t("open")}
                      </TableCell>
                      {canManage ? (
                        <TableCell className="text-end">
                          {r.effectiveTo === null || r.effectiveTo > today ? (
                            <EndSiRateDialog slug={slug} rateId={r.id} today={today} />
                          ) : null}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
