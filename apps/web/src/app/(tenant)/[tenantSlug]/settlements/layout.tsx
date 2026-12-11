import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getTenantContext } from "@/server/tenant-context";
import { CompanyNav } from "../organization/[companyId]/company-nav";
import { settlementTabs } from "./tabs";

/** End-of-service and final settlement (MODULES L): settlements, the liability, the rules. */
export default async function SettlementsLayout({ children, params }: LayoutProps<"/[tenantSlug]/settlements">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const tabs = settlementTabs(ctx);
  if (!Object.values(tabs).some(Boolean)) forbidden();
  const t = await getTranslations("settlements");
  const base = `/${ctx.tenantSlug}/settlements`;
  const items = [
    ...(tabs.list ? [{ href: base, label: t("tabs.list"), exact: true }] : []),
    ...(tabs.liability ? [{ href: `${base}/liability`, label: t("tabs.liability"), exact: false }] : []),
    ...(tabs.rules ? [{ href: `${base}/rules`, label: t("tabs.rules"), exact: false }] : []),
  ];
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-h1 font-semibold">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      {items.length > 1 ? <CompanyNav items={items} label={t("tabsLabel")} /> : null}
      {children}
    </>
  );
}
