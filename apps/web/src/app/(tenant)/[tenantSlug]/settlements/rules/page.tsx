import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { EXIT_TYPES, formatFactorSteps } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows } from "@/server/context";
import { todayOf } from "@/server/dal/employees/access";
import { eosCompanyOptions, listRuleSets } from "@/server/dal/settlements/rules";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyPicker } from "../../leave/company-picker";
import { pickCompany } from "../../payroll/parts";
import { calendarDay } from "../parts";
import { ActivateRuleSetButton, AddVersionDialog, CopyRuleSetDialog, type RulesDefaults } from "../settlement-forms";
import { settlementTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settlements.rules"))("title") };
}

/**
 * End-of-service rule sets (D12; CALCULATIONS §11.1): the Saudi preset, read-only, and copies
 * the tenant edits by adding versions from a date. The active set applies to new settlements.
 */
export default async function RulesPage({ params, searchParams }: PageProps<"/[tenantSlug]/settlements/rules">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!settlementTabs(ctx).rules) notFound();
  const db = appDb();
  const t = await getTranslations("settlements.rules");
  const te = await getTranslations("employees.exitTypes");
  const companies = await pageRead(eosCompanyOptions(db, ctx));
  if (companies.length === 0) return <EmptyState title={t("noCompany")} />;
  const companyId = pickCompany((await searchParams).companyId, companies);
  const sets = await pageRead(listRuleSets(db, ctx, companyId));
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  const manage = allows(ctx, "eos.ruleset.manage");
  return (
    <div className="flex flex-col gap-6">
      <CompanyPicker
        companies={companies.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn }))}
        current={companyId}
        href={(id) => `/${slug}/settlements/rules?companyId=${id}`}
        label={t("companies")}
      />
      <p className="text-muted-foreground">{t("verify")}</p>
      {sets.map((s) => {
        const name = ar ? s.nameAr : s.nameEn;
        const latest = s.versions[0];
        const defaults: RulesDefaults | null = latest
          ? {
              firstYears: latest.rules.tiers[0]?.upToYears ?? 5,
              firstMonths: latest.rules.tiers[0]?.months ?? "0.5",
              laterMonths: latest.rules.tiers[1]?.months ?? latest.rules.tiers[0]?.months ?? "1",
              excludedUnpaidLeaveThresholdDays: latest.rules.excludedUnpaidLeaveThresholdDays,
              noticeDaysEmployee: latest.rules.noticeDays.employee,
              noticeDaysEmployer: latest.rules.noticeDays.employer,
              factors: latest.rules.exitFactors,
            }
          : null;
        const headingId = `rules-${s.id}`;
        return (
          <section key={s.id} aria-labelledby={headingId} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id={headingId} className="flex flex-wrap items-center gap-2 text-h3 font-semibold">
                {name}
                {s.active ? <Badge variant="success">{t("active")}</Badge> : null}
                {s.preset ? <Badge variant="neutral">{t("preset")}</Badge> : null}
              </h2>
              {manage ? (
                <div className="flex flex-wrap gap-2">
                  <CopyRuleSetDialog slug={slug} ruleSetId={s.id} label={name} />
                  {!s.preset && defaults ? (
                    <AddVersionDialog
                      slug={slug}
                      ruleSetId={s.id}
                      today={todayOf(ctx)}
                      defaults={defaults}
                      label={name}
                    />
                  ) : null}
                  {!s.active ? (
                    <ActivateRuleSetButton slug={slug} ruleSetId={s.id} version={s.version} label={name} />
                  ) : null}
                </div>
              ) : null}
            </div>
            {s.versions.map((v) => (
              <div key={v.id} className="flex flex-col gap-2">
                <h3 className="font-medium">{t("from", { date: f.date(calendarDay(v.effectiveFrom)) })}</h3>
                <ul className="text-muted-foreground">
                  {v.rules.tiers.map((tier) => (
                    <li key={`${tier.upToYears}`}>
                      {tier.upToYears === null
                        ? t("tierLater", { months: tier.months })
                        : t("tierFirst", { years: f.number(tier.upToYears), months: tier.months })}
                    </li>
                  ))}
                  <li>{t("thresholdValue", { days: f.number(v.rules.excludedUnpaidLeaveThresholdDays) })}</li>
                  <li>
                    {t("noticeValue", {
                      employee: f.number(v.rules.noticeDays.employee),
                      employer: f.number(v.rules.noticeDays.employer),
                    })}
                  </li>
                </ul>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("exitType")}</TableHead>
                        <TableHead>{t("factorSteps")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {EXIT_TYPES.map((type) => (
                        <TableRow key={type}>
                          <TableCell>{te(type)}</TableCell>
                          <TableCell dir="ltr" className="tabular">
                            {formatFactorSteps(v.rules.exitFactors[type] ?? [])}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
