import { Badge } from "@dmhr/ui/components/badge";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { uuid } from "@dmhr/validation";
import { companyOptions } from "@/server/dal/organization/companies";
import { appDb } from "@/server/db";
import { getTenantContext } from "@/server/tenant-context";
import { companyTabs } from "../tabs";
import { CompanyNav } from "./company-nav";

/** One company's pages (MODULES B and C): its name, then the tabs this member may open. */
export default async function CompanyLayout({
  children,
  params,
}: LayoutProps<"/[tenantSlug]/organization/[companyId]">) {
  const { tenantSlug, companyId } = await params;
  if (!uuid.safeParse(companyId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const company = (await companyOptions(appDb(), ctx)).find((c) => c.id === companyId);
  if (!company) notFound();
  const t = await getTranslations("organization");
  const ar = (await getLocale()) === "ar";
  const base = `/${ctx.tenantSlug}/organization/${company.id}`;
  const items = companyTabs(ctx).map((tab) => ({
    href: `${base}${tab.path}`,
    label: t(`tabs.${tab.key}`),
    exact: tab.path === "",
  }));
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${ctx.tenantSlug}/organization`}>
        {t("back")}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-h1 font-semibold">{ar ? company.nameAr : company.nameEn}</h1>
        {company.active ? null : <Badge variant="neutral">{t("inactive")}</Badge>}
      </div>
      <CompanyNav items={items} label={t("tabsLabel")} />
      {children}
    </>
  );
}
