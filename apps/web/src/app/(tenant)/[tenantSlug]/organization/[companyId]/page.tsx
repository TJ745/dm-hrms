import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@dmhr/permissions";
import { allows } from "@/server/context";
import { type CompanyDetail, getCompany } from "@/server/dal/organization/companies";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyForm } from "../company-form";
import { ActiveToggle } from "../org-ui";
import { companyTabs } from "../tabs";
import { WeekDays } from "./calendars/week-days";
import { LogoUpload } from "./logo-upload";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.tabs"))("profile") };
}

/**
 * The company profile (MODULES B). With `company.view` only, the details are read-only (D48);
 * members without it go to their first tab.
 */
export default async function CompanyProfilePage({ params }: PageProps<"/[tenantSlug]/organization/[companyId]">) {
  const { tenantSlug, companyId } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!allows(ctx, "company.view")) {
    const first = companyTabs(ctx)[0];
    redirect(first ? `/${ctx.tenantSlug}/organization/${companyId}${first.path}` : `/${ctx.tenantSlug}/organization`);
  }
  const company = await pageRead(getCompany(appDb(), ctx, companyId));
  const t = await getTranslations("organization");
  const ar = (await getLocale()) === "ar";
  const name = ar ? company.nameAr : company.nameEn;
  const manage = allows(ctx, "company.profile.manage") && can(ctx.access, "company.profile.manage", { companyId });
  if (!manage) return <CompanyDetails company={company} ar={ar} />;
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("logo.title")}</h2>
          </CardTitle>
          <CardDescription>{t("logo.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <LogoUpload
            slug={ctx.tenantSlug}
            companyId={company.id}
            companyName={name}
            logo={company.logo ? { url: company.logo.url, name: company.logo.name } : null}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("company.profileTitle")}</h2>
          </CardTitle>
          <CardDescription>{t("company.nextNumberIs", { number: company.nextEmployeeNumber })}</CardDescription>
        </CardHeader>
        <CardContent>
          <CompanyForm slug={ctx.tenantSlug} company={{ ...company, companyId: company.id }} />
        </CardContent>
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-muted-foreground">
          {company.active ? t("company.deactivateNote") : t("company.inactiveNote")}
        </p>
        <ActiveToggle slug={ctx.tenantSlug} kind="company" id={company.id} active={company.active} name={name} />
      </div>
    </div>
  );
}

/** The profile for members who may view but not edit it (D48). */
async function CompanyDetails({ company, ar }: { company: CompanyDetail; ar: boolean }) {
  const t = await getTranslations("organization");
  const tm = await getTranslations("organization.months");
  const a = company.address;
  const address = [a.building, a.street, a.district, a.city, a.postalCode].filter(Boolean).join(ar ? "، " : ", ");
  const rows: [string, React.ReactNode][] = [
    [
      t("fields.nameAr"),
      <bdi key="ar" lang="ar">
        {company.nameAr}
      </bdi>,
    ],
    [
      t("fields.nameEn"),
      <bdi key="en" lang="en">
        {company.nameEn}
      </bdi>,
    ],
    [
      t("company.crNumber"),
      <bdi key="cr" className="tabular">
        {company.crNumber}
      </bdi>,
    ],
    [t("company.vatNumber"), company.vatNumber ? <bdi className="tabular">{company.vatNumber}</bdi> : "—"],
    [t("fields.address"), address || "—"],
    [t("company.timezone"), <bdi key="tz">{company.timezone}</bdi>],
    [t("company.fiscalYearStart"), tm(String(company.fiscalYearStartMonth))],
    [t("company.workWeek"), <WeekDays key="ww" days={company.workWeek} />],
    [
      t("company.nextNumber"),
      <bdi key="n" className="tabular">
        {company.nextEmployeeNumber}
      </bdi>,
    ],
    [t("status"), company.active ? t("isActive") : t("inactive")],
  ];
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("company.profileTitle")}</h2>
          </CardTitle>
          <CardDescription>{t("readOnly")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6 sm:flex-row sm:items-start">
          {company.logo ? (
            // A presigned link that expires in minutes: next/image would cache it.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={company.logo.url}
              alt={t("logo.alt", { name: ar ? company.nameAr : company.nameEn })}
              className="size-24 rounded-md border object-contain"
            />
          ) : null}
          <dl className="grid flex-1 gap-x-6 gap-y-3 sm:grid-cols-[max-content_1fr]">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
