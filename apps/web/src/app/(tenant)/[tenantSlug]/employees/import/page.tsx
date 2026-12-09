import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/page-header";
import { placementOptions } from "@/server/dal/employees/employees";
import { REQUIRED_COLUMNS } from "@/server/dal/employees/import";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { ImportFlow } from "./import-flow";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("employees.import"))("title") };
}

/**
 * Excel import (MODULES E AC3): upload, check every row (nothing is saved), then create all
 * employees at once or none. One company per file.
 */
export default async function ImportPage({ params }: PageProps<"/[tenantSlug]/employees/import">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const options = await pageRead(placementOptions(appDb(), ctx, "employee.import"));
  const t = await getTranslations("employees.import");
  const tc = await getTranslations("employees.import.columns");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/employees`}>
        {t("back")}
      </Link>
      <PageHeader title={t("title")} description={t("description")} />
      {options.companies.length === 0 ? (
        <EmptyState title={t("noCompany")} />
      ) : (
        <>
          <ol className="flex max-w-3xl list-decimal flex-col gap-2 ps-5">
            <li>
              {t("step1")}{" "}
              <a
                className="font-medium text-primary underline-offset-4 hover:underline"
                href={`/${slug}/employees/import/template`}
                download
              >
                {t("template")}
              </a>
            </li>
            <li>{t("step2", { columns: REQUIRED_COLUMNS.map((c) => tc(`${c}.label`)).join(ar ? "، " : ", ") })}</li>
            <li>{t("step3")}</li>
          </ol>
          <ImportFlow
            slug={slug}
            companies={options.companies.map((c) => ({ value: c.id, label: ar ? c.nameAr : c.nameEn }))}
          />
        </>
      )}
    </>
  );
}
