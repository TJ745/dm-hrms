import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { documentCompanies, listCompanyDocuments, listDocumentCategories } from "@/server/dal/documents";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { categoryChoices } from "../../categories";
import { UploadDialog } from "../../document-controls";
import { DocumentTable } from "../../document-table";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("documents.company"))("title") };
}

/** A company's own documents (MODULES F): commercial registration, licences and the like. */
export default async function CompanyDocumentsPage({
  params,
}: PageProps<"/[tenantSlug]/documents/company/[companyId]">) {
  const { tenantSlug, companyId } = await params;
  if (!uuid.safeParse(companyId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const db = appDb();
  const [docs, categories, companies] = await pageRead(
    Promise.all([
      listCompanyDocuments(db, ctx, companyId),
      listDocumentCategories(db, ctx),
      documentCompanies(db, ctx),
    ]),
  );
  const company = companies.find((c) => c.id === companyId);
  if (!company) notFound();
  const t = await getTranslations("documents");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const choices = categoryChoices(ctx, categories, "company");
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/documents`}>
        {t("back")}
      </Link>
      <PageHeader
        title={t("company.pageTitle", { company: ar ? company.nameAr : company.nameEn })}
        actions={
          docs.canUpload ? (
            choices.length > 0 ? (
              <UploadDialog slug={slug} owner={{ ownerType: "company", companyId }} categories={choices} />
            ) : null
          ) : null
        }
      />
      {docs.canUpload && choices.length === 0 ? (
        <p className="text-muted-foreground">{t("company.noCategories")}</p>
      ) : null}
      <DocumentTable slug={slug} items={docs.items} categories={choices} empty={t("emptyCompany")} />
    </>
  );
}
