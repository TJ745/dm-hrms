import { Button } from "@dmhr/ui/components/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { cn } from "@dmhr/ui/lib/utils";
import { expiryQuery } from "@dmhr/validation";
import { Building2Icon, SearchIcon, SettingsIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { allows } from "@/server/context";
import { EXPIRY_PAGE, documentCompanies, expiryDashboard, listDocumentCategories } from "@/server/dal/documents";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { DocumentStatusBadge } from "./document-table";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("documents"))("title") };
}

const VIEWS = ["attention", "expired", "expiring", "requested", "all"] as const;

/** The expiry dashboard (MODULES F): what needs attention across the member's reach. */
export default async function DocumentsPage({ params, searchParams }: PageProps<"/[tenantSlug]/documents">) {
  const { tenantSlug } = await params;
  const query = expiryQuery.parse(await searchParams);
  const ctx = await getTenantContext(tenantSlug);
  const db = appDb();
  const [result, categories, companies] = await pageRead(
    Promise.all([expiryDashboard(db, ctx, query), listDocumentCategories(db, ctx), documentCompanies(db, ctx)]),
  );
  const t = await getTranslations("documents");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  const base = `/${slug}/documents`;
  const href = (over: { status?: string; page?: number }) => {
    const p = new URLSearchParams({ status: over.status ?? query.status });
    if (query.categoryId) p.set("categoryId", query.categoryId);
    if (over.page && over.page > 1) p.set("page", String(over.page));
    return `${base}?${p}`;
  };
  const expired = result.counts.expired ?? 0;
  const expiring = result.counts.expiring ?? 0;
  const requested = result.counts.requested ?? 0;
  const counts: Record<(typeof VIEWS)[number], number | null> = {
    attention: expired + expiring + requested,
    expired,
    expiring,
    requested,
    all: null,
  };

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          allows(ctx, "document.category.manage") ? (
            <Button asChild variant="outline">
              <Link href={`${base}/categories`}>
                <SettingsIcon aria-hidden />
                {t("categories.title")}
              </Link>
            </Button>
          ) : null
        }
      />

      {companies.length > 0 ? (
        <section aria-labelledby="company-docs-h" className="flex flex-col gap-2">
          <h2 id="company-docs-h" className="text-h3 font-semibold">
            {t("company.heading")}
          </h2>
          <ul className="flex flex-wrap gap-2">
            {companies.map((c) => (
              <li key={c.id}>
                <Button asChild variant="outline" size="sm">
                  <Link href={`${base}/company/${c.id}`}>
                    <Building2Icon aria-hidden />
                    {ar ? c.nameAr : c.nameEn}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="expiry-h" className="flex flex-col gap-3">
        <h2 id="expiry-h" className="text-h3 font-semibold">
          {t("expiry.heading")}
        </h2>
        <nav aria-label={t("expiry.views")} className="overflow-x-auto border-b">
          <ul className="flex gap-1">
            {VIEWS.map((v) => {
              const current = query.status === v;
              const count = counts[v];
              return (
                <li key={v}>
                  <Link
                    href={href({ status: v })}
                    aria-current={current ? "page" : undefined}
                    className={cn(
                      "inline-flex h-10 items-center gap-2 border-b-2 px-3 whitespace-nowrap text-muted-foreground hover:text-foreground",
                      current ? "border-primary font-medium text-foreground" : "border-transparent",
                    )}
                  >
                    {t(`expiry.view.${v}`)}
                    {count !== null ? (
                      <span className="min-w-6 rounded-sm bg-muted px-1.5 text-center text-caption tabular">
                        {f.number(count)}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <form className="flex flex-wrap items-end gap-2" role="search" aria-label={t("expiry.filter")}>
          <input type="hidden" name="status" value={query.status} />
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-muted-foreground">{t("fields.category")}</span>
            <select
              name="categoryId"
              defaultValue={query.categoryId ?? ""}
              className="h-9 rounded-md border bg-card px-2"
            >
              <option value="">{t("expiry.allCategories")}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {ar ? c.nameAr : c.nameEn}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline">
            <SearchIcon aria-hidden />
            {t("expiry.apply")}
          </Button>
        </form>

        {result.items.length === 0 ? (
          <EmptyState title={t(`expiry.empty.${query.status}`)} />
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("expiry.owner")}</TableHead>
                  <TableHead>{t("fields.title")}</TableHead>
                  <TableHead>{t("fields.category")}</TableHead>
                  <TableHead>{t("fields.expiryDate")}</TableHead>
                  <TableHead>{t("fields.status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.items.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      {r.owner.type === "employee" ? (
                        <Link
                          className="font-medium text-primary underline-offset-4 hover:underline"
                          href={`/${slug}/employees/${r.owner.id}/documents`}
                        >
                          {ar ? r.owner.nameAr : r.owner.nameEn}{" "}
                          <bdi className="text-muted-foreground tabular">({r.owner.number})</bdi>
                        </Link>
                      ) : (
                        <Link
                          className="font-medium text-primary underline-offset-4 hover:underline"
                          href={`${base}/company/${r.owner.id}`}
                        >
                          {ar ? r.owner.nameAr : r.owner.nameEn}
                        </Link>
                      )}
                    </TableCell>
                    <TableCell>{r.title}</TableCell>
                    <TableCell>{ar ? r.category.nameAr : r.category.nameEn}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Day value={r.expiryDate} />
                    </TableCell>
                    <TableCell>
                      <DocumentStatusBadge status={r.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pager page={result.page} hasMore={result.page * EXPIRY_PAGE < result.total} href={(p) => href({ page: p })} />
      </section>
    </>
  );
}
