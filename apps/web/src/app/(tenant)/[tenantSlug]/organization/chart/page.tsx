import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type * as React from "react";
import { EmptyState, PageHeader } from "@/components/page-header";
import { requirePermission } from "@/server/context";
import { companyOptions } from "@/server/dal/organization/companies";
import { type DepartmentNode, departmentChart } from "@/server/dal/organization/structure";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.chart"))("title") };
}

/**
 * The organizational chart (MODULES C): the department tree of one company, read-only. People,
 * managers and the as-of date join it with employees in Phase 8 (D41).
 */
export default async function ChartPage({ params, searchParams }: PageProps<"/[tenantSlug]/organization/chart">) {
  const { tenantSlug } = await params;
  const { company } = await searchParams;
  const ctx = await getTenantContext(tenantSlug);
  await pageRead(Promise.resolve().then(() => requirePermission(ctx, "org.chart.view")));
  const t = await getTranslations("organization.chart");
  const ar = (await getLocale()) === "ar";
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);
  const companies = (await companyOptions(appDb(), ctx)).filter((c) => c.active);
  const chosen = companies.find((c) => c.id === company) ?? companies[0];
  const departments = chosen ? await pageRead(departmentChart(appDb(), ctx, chosen.id)) : [];
  const active = departments.filter((d) => d.active);
  const children = new Map<string | null, DepartmentNode[]>();
  for (const d of active) {
    const parent = d.parentId && active.some((p) => p.id === d.parentId) ? d.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), d]);
  }
  const branch = (parent: string | null): React.ReactNode => {
    const nodes = (children.get(parent) ?? []).sort((a, b) => a.code.localeCompare(b.code));
    if (nodes.length === 0) return null;
    return (
      <ul className={parent ? "ms-4 flex flex-col gap-2 border-s ps-4" : "flex flex-col gap-2"}>
        {nodes.map((d) => (
          <li key={d.id} className="flex flex-col gap-2">
            <div className="flex flex-col rounded-md border bg-card px-3 py-2">
              <span className="font-medium">{name(d)}</span>
              <span className="text-caption text-muted-foreground">
                <bdi>{d.code}</bdi>
                {d.teams.filter((x) => x.active).length > 0
                  ? ` · ${d.teams
                      .filter((x) => x.active)
                      .map(name)
                      .join(ar ? "، " : ", ")}`
                  : ""}
              </span>
            </div>
            {branch(d.id)}
          </li>
        ))}
      </ul>
    );
  };

  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      {companies.length > 1 ? (
        <nav aria-label={t("companiesLabel")}>
          <ul className="flex flex-wrap gap-2">
            {companies.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/${ctx.tenantSlug}/organization/chart?company=${c.id}`}
                  aria-current={c.id === chosen?.id ? "page" : undefined}
                  className={
                    c.id === chosen?.id
                      ? "inline-flex h-9 items-center rounded-md bg-primary px-3 font-medium text-primary-foreground"
                      : "inline-flex h-9 items-center rounded-md border bg-card px-3 hover:bg-muted"
                  }
                >
                  {name(c)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {!chosen || active.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <section aria-label={t("treeLabel", { company: name(chosen) })}>{branch(null)}</section>
      )}
    </>
  );
}
