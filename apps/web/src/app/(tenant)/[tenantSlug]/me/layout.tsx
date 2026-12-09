import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows } from "@/server/context";
import { CompanyNav } from "../organization/[companyId]/company-nav";
import { loadMe } from "./load";

/** The employee's own pages (D46): profile and documents. */
export default async function MeLayout({ children, params }: LayoutProps<"/[tenantSlug]/me">) {
  const { tenantSlug } = await params;
  const { ctx, employee } = await loadMe(tenantSlug);
  const t = await getTranslations("me");
  if (!employee) {
    return (
      <>
        <h1 className="text-h1 font-semibold">{t("title")}</h1>
        <EmptyState title={t("notLinked")} body={t("notLinkedBody")} />
      </>
    );
  }
  const ar = (await getLocale()) === "ar";
  const base = `/${ctx.tenantSlug}/me`;
  const items = [{ href: base, label: t("tabs.profile"), exact: true }];
  if (allows(ctx, "self.document.view"))
    items.push({ href: `${base}/documents`, label: t("tabs.documents"), exact: false });
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-h1 font-semibold">{ar ? employee.nameAr : employee.nameEn}</h1>
        <p className="text-muted-foreground">
          {t("number")} <bdi className="tabular">{employee.employeeNumber}</bdi>
        </p>
      </div>
      {items.length > 1 ? <CompanyNav items={items} label={t("tabsLabel")} /> : null}
      {children}
    </>
  );
}
