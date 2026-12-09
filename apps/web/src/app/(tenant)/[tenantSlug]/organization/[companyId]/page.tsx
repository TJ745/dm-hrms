import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { allows } from "@/server/context";
import { getCompany } from "@/server/dal/organization/companies";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyForm } from "../company-form";
import { ActiveToggle } from "../org-ui";
import { companyTabs } from "../tabs";
import { LogoUpload } from "./logo-upload";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.tabs"))("profile") };
}

/** The company profile (MODULES B). Members without profile rights go to their first tab. */
export default async function CompanyProfilePage({ params }: PageProps<"/[tenantSlug]/organization/[companyId]">) {
  const { tenantSlug, companyId } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!allows(ctx, "company.profile.manage")) {
    const first = companyTabs(ctx)[0];
    redirect(first ? `/${ctx.tenantSlug}/organization/${companyId}${first.path}` : `/${ctx.tenantSlug}/organization`);
  }
  const company = await pageRead(getCompany(appDb(), ctx, companyId));
  const t = await getTranslations("organization");
  const ar = (await getLocale()) === "ar";
  const name = ar ? company.nameAr : company.nameEn;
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
