import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows, usable } from "@/server/context";
import { CompanyNav } from "../organization/[companyId]/company-nav";
import { loadMe } from "./load";

/** The employee's own pages (D46): profile, documents, attendance, schedule, leave, payslips, loans and HR requests. */
export default async function MeLayout({ children, params }: LayoutProps<"/[tenantSlug]/me">) {
  const { tenantSlug } = await params;
  const { ctx, employee } = await loadMe(tenantSlug);
  const t = await getTranslations("me");
  // An employee who has left keeps their payslips and settlement documents only (MODULES L).
  if (!employee && ctx.employeeId && usable(ctx, "self.payslip.view")) {
    return (
      <>
        <h1 className="text-h1 font-semibold">{t("title")}</h1>
        <p className="text-muted-foreground">{t("exitedOnly")}</p>
        {children}
      </>
    );
  }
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
  if (usable(ctx, "self.attendance.view")) {
    items.push({ href: `${base}/attendance`, label: t("tabs.attendance"), exact: false });
    items.push({ href: `${base}/schedule`, label: t("tabs.schedule"), exact: false });
  }
  if (usable(ctx, "self.leave.view")) items.push({ href: `${base}/leave`, label: t("tabs.leave"), exact: false });
  if (usable(ctx, "self.payslip.view"))
    items.push({ href: `${base}/payslips`, label: t("tabs.payslips"), exact: false });
  if (usable(ctx, "self.loan.view")) items.push({ href: `${base}/loans`, label: t("tabs.loans"), exact: false });
  if (usable(ctx, "self.hr_request.submit"))
    items.push({ href: `${base}/requests`, label: t("tabs.requests"), exact: false });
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
