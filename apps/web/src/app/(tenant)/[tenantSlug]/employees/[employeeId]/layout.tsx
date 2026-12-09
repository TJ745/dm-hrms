import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { CompanyNav } from "../../organization/[companyId]/company-nav";
import { StatusBadge } from "../status-badge";
import { employeeTabs, loadEmployee } from "./load";

/** One employee's record (MODULES E): name, number and status, then the tabs this member may open. */
export default async function EmployeeLayout({
  children,
  params,
}: LayoutProps<"/[tenantSlug]/employees/[employeeId]">) {
  const { tenantSlug, employeeId } = await params;
  const { ctx, employee } = await loadEmployee(tenantSlug, employeeId);
  const t = await getTranslations("employees");
  const ar = (await getLocale()) === "ar";
  const name = ar ? employee.nameAr : employee.nameEn;
  const base = `/${ctx.tenantSlug}/employees/${employee.id}`;
  const items = employeeTabs(employee).map((tab) => ({
    href: `${base}${tab.path}`,
    label: t(`tabs.${tab.key}`),
    exact: tab.path === "",
  }));
  const initials = (
    ar
      ? [employee.names.firstNameAr, employee.names.familyNameAr]
      : [employee.names.firstNameEn, employee.names.familyNameEn]
  )
    .map((n) => n.charAt(0))
    .join("");
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${ctx.tenantSlug}/employees`}>
        {t("back")}
      </Link>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-muted text-h3 font-semibold text-muted-foreground">
          {employee.photoUrl ? (
            // A signed URL that expires: next/image would cache it past its lifetime.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={employee.photoUrl} alt={t("photoAlt", { name })} className="size-full object-cover" />
          ) : (
            <span aria-hidden>{initials}</span>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 font-semibold">{name}</h1>
          <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <bdi className="tabular">{employee.employeeNumber}</bdi>
            <StatusBadge status={employee.status} />
          </p>
        </div>
      </div>
      {items.length > 1 ? <CompanyNav items={items} label={t("tabsLabel")} /> : null}
      {children}
    </>
  );
}
