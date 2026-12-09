import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getTenantContext } from "@/server/tenant-context";
import { CompanyNav } from "../organization/[companyId]/company-nav";
import { attendanceTabs } from "./tabs";

/** Attendance for HR and managers (MODULES G): the daily board, flagged punches, overtime. */
export default async function AttendanceLayout({ children, params }: LayoutProps<"/[tenantSlug]/attendance">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const tabs = attendanceTabs(ctx);
  if (!tabs.board && !tabs.reviews && !tabs.overtime) forbidden();
  const t = await getTranslations("attendance");
  const base = `/${ctx.tenantSlug}/attendance`;
  const items = [
    ...(tabs.board ? [{ href: base, label: t("tabs.board"), exact: true }] : []),
    ...(tabs.reviews ? [{ href: `${base}/reviews`, label: t("tabs.reviews"), exact: false }] : []),
    ...(tabs.overtime ? [{ href: `${base}/overtime`, label: t("tabs.overtime"), exact: false }] : []),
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
