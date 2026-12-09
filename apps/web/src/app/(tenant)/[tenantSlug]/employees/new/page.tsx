import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/page-header";
import { allows } from "@/server/context";
import { todayOf } from "@/server/dal/employees/access";
import { employeeChoices, placementOptions } from "@/server/dal/employees/employees";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { HireForm } from "./hire-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("employees.hire"))("title") };
}

/** Hire an employee (MODULES E). The number is given when saving, from the company's sequence. */
export default async function HirePage({ params }: PageProps<"/[tenantSlug]/employees/new">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const [options, managers] = await pageRead(
    Promise.all([placementOptions(appDb(), ctx), employeeChoices(appDb(), ctx, ["employee.create"])]),
  );
  const t = await getTranslations("employees.hire");
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      {options.companies.length === 0 ? (
        <EmptyState title={t("noCompany")} body={t("noCompanyBody")} />
      ) : (
        <HireForm
          slug={ctx.tenantSlug}
          choices={{ ...options, managers }}
          today={todayOf(ctx)}
          withIdentity={allows(ctx, "employee.identity.manage")}
        />
      )}
    </>
  );
}
