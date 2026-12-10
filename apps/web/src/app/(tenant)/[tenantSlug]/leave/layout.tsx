import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getTenantContext } from "@/server/tenant-context";
import { CompanyNav } from "../organization/[companyId]/company-nav";
import { leaveTabs } from "./tabs";

/** Leave for HR and managers (MODULES I): requests, the calendar, types, policies, opening balances. */
export default async function LeaveLayout({ children, params }: LayoutProps<"/[tenantSlug]/leave">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const tabs = leaveTabs(ctx);
  if (!Object.values(tabs).some(Boolean)) forbidden();
  const t = await getTranslations("leave");
  const base = `/${ctx.tenantSlug}/leave`;
  const items = [
    ...(tabs.requests ? [{ href: base, label: t("tabs.requests"), exact: true }] : []),
    ...(tabs.calendar ? [{ href: `${base}/calendar`, label: t("tabs.calendar"), exact: false }] : []),
    ...(tabs.types ? [{ href: `${base}/types`, label: t("tabs.types"), exact: false }] : []),
    ...(tabs.policies ? [{ href: `${base}/policies`, label: t("tabs.policies"), exact: false }] : []),
    ...(tabs.opening ? [{ href: `${base}/opening`, label: t("tabs.opening"), exact: false }] : []),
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
