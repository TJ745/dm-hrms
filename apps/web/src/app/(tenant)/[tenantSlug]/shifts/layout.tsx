import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getTenantContext } from "@/server/tenant-context";
import { CompanyNav } from "../organization/[companyId]/company-nav";
import { shiftTabs } from "./load";

/** Shifts and schedules (MODULES H). */
export default async function ShiftsLayout({ children, params }: LayoutProps<"/[tenantSlug]/shifts">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const tabs = shiftTabs(ctx);
  if (!tabs.grid) forbidden();
  const t = await getTranslations("shifts");
  const base = `/${ctx.tenantSlug}/shifts`;
  const items = [
    { href: base, label: t("tabs.schedule"), exact: true },
    ...(tabs.definitions
      ? [
          { href: `${base}/definitions`, label: t("tabs.shifts"), exact: false },
          { href: `${base}/rotations`, label: t("tabs.rotations"), exact: false },
        ]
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
