import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getTenantContext } from "@/server/tenant-context";
import { CompanyNav } from "../organization/[companyId]/company-nav";
import { payrollTabs } from "./tabs";

/** Payroll (MODULES J): runs, variable inputs, adjustments, and the salary and SI setup. */
export default async function PayrollLayout({ children, params }: LayoutProps<"/[tenantSlug]/payroll">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const tabs = payrollTabs(ctx);
  if (!Object.values(tabs).some(Boolean)) forbidden();
  const t = await getTranslations("payroll");
  const base = `/${ctx.tenantSlug}/payroll`;
  const items = [
    ...(tabs.runs ? [{ href: base, label: t("tabs.runs"), exact: true }] : []),
    ...(tabs.inputs ? [{ href: `${base}/inputs`, label: t("tabs.inputs"), exact: false }] : []),
    ...(tabs.adjustments ? [{ href: `${base}/adjustments`, label: t("tabs.adjustments"), exact: false }] : []),
    ...(tabs.components ? [{ href: `${base}/components`, label: t("tabs.components"), exact: false }] : []),
    ...(tabs.structures ? [{ href: `${base}/structures`, label: t("tabs.structures"), exact: false }] : []),
    ...(tabs.socialInsurance
      ? [{ href: `${base}/social-insurance`, label: t("tabs.socialInsurance"), exact: false }]
      : []),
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
