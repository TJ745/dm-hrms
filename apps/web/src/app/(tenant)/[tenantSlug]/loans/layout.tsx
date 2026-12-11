import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getTenantContext } from "@/server/tenant-context";
import { CompanyNav } from "../organization/[companyId]/company-nav";
import { loanTabs } from "./tabs";

/** Loans and advances (MODULES K): requests and balances, and the loan types. */
export default async function LoansLayout({ children, params }: LayoutProps<"/[tenantSlug]/loans">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const tabs = loanTabs(ctx);
  if (!tabs.list && !tabs.types) forbidden();
  const t = await getTranslations("loans");
  const base = `/${ctx.tenantSlug}/loans`;
  const items = [
    ...(tabs.list ? [{ href: base, label: t("tabs.list"), exact: true }] : []),
    ...(tabs.types ? [{ href: `${base}/types`, label: t("tabs.types"), exact: false }] : []),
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
