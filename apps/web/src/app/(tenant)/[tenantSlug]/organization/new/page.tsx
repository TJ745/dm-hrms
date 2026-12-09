import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/server/context";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyForm } from "../company-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.company"))("newTitle") };
}

export default async function NewCompanyPage({ params }: PageProps<"/[tenantSlug]/organization/new">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  // Creating a company needs company.profile.manage tenant-wide.
  await pageRead(Promise.resolve().then(() => requirePermission(ctx, "company.profile.manage", {})));
  const t = await getTranslations("organization");
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${ctx.tenantSlug}/organization`}>
        {t("back")}
      </Link>
      <PageHeader title={t("company.newTitle")} description={t("company.newDescription")} />
      <CompanyForm slug={ctx.tenantSlug} />
    </>
  );
}
