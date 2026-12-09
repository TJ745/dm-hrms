import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/server/context";
import { listDocumentCategories } from "@/server/dal/documents";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CategoryActiveToggle, CategoryDialog } from "./category-controls";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("documents.categories"))("title") };
}

/** Document categories (MODULES F): the Saudi presets plus the tenant's own. */
export default async function CategoriesPage({ params }: PageProps<"/[tenantSlug]/documents/categories">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const categories = await pageRead(
    (async () => {
      requirePermission(ctx, "document.category.manage");
      return listDocumentCategories(appDb(), ctx);
    })(),
  );
  const t = await getTranslations("documents");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/documents`}>
        {t("back")}
      </Link>
      <PageHeader
        title={t("categories.title")}
        description={t("categories.description")}
        actions={<CategoryDialog slug={slug} />}
      />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("categories.name")}</TableHead>
              <TableHead>{t("categories.code")}</TableHead>
              <TableHead>{t("categories.appliesTo")}</TableHead>
              <TableHead>{t("categories.sensitivity")}</TableHead>
              <TableHead>{t("categories.reminders")}</TableHead>
              <TableHead className="text-end">{t("actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {categories.map((c) => {
              const name = ar ? c.nameAr : c.nameEn;
              return (
                <TableRow key={c.id}>
                  <TableCell>
                    <span className="font-medium">{name}</span>
                    {c.presetCode ? (
                      <Badge variant="neutral" className="ms-2">
                        {t("categories.preset")}
                      </Badge>
                    ) : null}
                    {c.active ? null : (
                      <Badge variant="neutral" className="ms-2">
                        {t("categories.inactive")}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <bdi className="font-mono text-caption">{c.code}</bdi>
                  </TableCell>
                  <TableCell>{t(`categories.owners.${c.appliesTo}`)}</TableCell>
                  <TableCell>{t(`sensitivities.${c.sensitivity}`)}</TableCell>
                  <TableCell className="tabular">
                    {c.tracksExpiry
                      ? t("categories.remindersDays", {
                          days: c.reminderOffsets.map((d) => f.number(d)).join(ar ? "، " : ", "),
                        })
                      : t("categories.noExpiry")}
                  </TableCell>
                  <TableCell className="text-end">
                    <div className="flex justify-end gap-1">
                      <CategoryDialog slug={slug} category={c} />
                      <CategoryActiveToggle slug={slug} id={c.id} active={c.active} name={name} />
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
