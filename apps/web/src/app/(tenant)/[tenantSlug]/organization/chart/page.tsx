import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type * as React from "react";
import { Button } from "@dmhr/ui/components/button";
import { Input } from "@dmhr/ui/components/input";
import { asOfQuery } from "@dmhr/validation";
import { Day } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { requirePermission } from "@/server/context";
import { todayOf } from "@/server/dal/employees/access";
import { type ChartPerson, peopleChart } from "@/server/dal/employees/lifecycle";
import { companyOptions } from "@/server/dal/organization/companies";
import { type DepartmentNode, departmentChart } from "@/server/dal/organization/structure";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { SelectField } from "../org-ui";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.chart"))("title") };
}

/**
 * The organizational chart (MODULES C): the department tree of one company, read-only, or its
 * people by reporting line on a chosen date (D41).
 */
export default async function ChartPage({ params, searchParams }: PageProps<"/[tenantSlug]/organization/chart">) {
  const { tenantSlug } = await params;
  const { company, view, asOf: rawAsOf, department, branch: branchFilter, q } = await searchParams;
  const ctx = await getTenantContext(tenantSlug);
  await pageRead(Promise.resolve().then(() => requirePermission(ctx, "org.chart.view")));
  const t = await getTranslations("organization.chart");
  const ar = (await getLocale()) === "ar";
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);
  const companies = (await companyOptions(appDb(), ctx)).filter((c) => c.active);
  const chosen = companies.find((c) => c.id === company) ?? companies[0];
  const people = view === "people";
  const parsed = asOfQuery.safeParse({ asOf: typeof rawAsOf === "string" ? rawAsOf : undefined });
  const asOf = (parsed.success ? parsed.data.asOf : null) ?? todayOf(ctx);
  const base = `/${ctx.tenantSlug}/organization/chart`;
  const href = (over: { company?: string; view?: string }) => {
    const p = new URLSearchParams();
    const c = over.company ?? chosen?.id;
    if (c) p.set("company", c);
    if ((over.view ?? (people ? "people" : "")) === "people") {
      p.set("view", "people");
      p.set("asOf", asOf);
    }
    return `${base}?${p}`;
  };
  if (people && chosen) {
    const all = await pageRead(peopleChart(appDb(), ctx, { companyId: chosen.id, asOf }));
    const tree = await pageRead(departmentChart(appDb(), ctx, chosen.id));
    const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim() : "");
    const filters = { department: one(department), branch: one(branchFilter), q: one(q).slice(0, 100) };
    // A department includes its sub-departments.
    const inDepartment = new Set<string>();
    if (filters.department) {
      const queue = [filters.department];
      while (queue.length > 0) {
        const id = queue.pop()!;
        if (inDepartment.has(id)) continue;
        inDepartment.add(id);
        queue.push(...tree.filter((d) => d.parentId === id).map((d) => d.id));
      }
    }
    const needle = filters.q.toLocaleLowerCase();
    const persons = all.filter(
      (p) =>
        (!filters.department || inDepartment.has(p.departmentId)) &&
        (!filters.branch || p.branch.id === filters.branch) &&
        (!needle ||
          [p.nameAr, p.nameEn.toLocaleLowerCase(), p.number.toLocaleLowerCase()].some((x) => x.includes(needle))),
    );
    const branches = [...new Map(all.map((p) => [p.branch.id, p.branch])).values()];
    return (
      <>
        <PageHeader title={t("title")} description={t("peopleDescription")} />
        <ChartNav t={t} companies={companies} chosen={chosen?.id} people href={href} name={name} />
        <form className="flex flex-wrap items-end gap-3" aria-label={t("filtersLabel")}>
          <input type="hidden" name="company" value={chosen.id} />
          <input type="hidden" name="view" value="people" />
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-muted-foreground">{t("asOf")}</span>
            <Input type="date" name="asOf" dir="ltr" defaultValue={asOf} className="w-44" />
          </label>
          <div className="w-52">
            <SelectField
              name="department"
              label={t("department")}
              noneLabel={t("allDepartments")}
              options={tree.filter((d) => d.active).map((d) => ({ value: d.id, label: name(d) }))}
              defaultValue={filters.department}
            />
          </div>
          <div className="w-52">
            <SelectField
              name="branch"
              label={t("branch")}
              noneLabel={t("allBranches")}
              options={branches.map((b) => ({ value: b.id, label: name(b) }))}
              defaultValue={filters.branch}
            />
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-muted-foreground">{t("search")}</span>
            <Input type="search" name="q" defaultValue={filters.q} maxLength={100} className="w-52" />
          </label>
          <Button type="submit" variant="outline">
            {t("show")}
          </Button>
        </form>
        {all.length === 0 ? (
          <EmptyState title={t("noPeople")} />
        ) : persons.length === 0 ? (
          <EmptyState title={t("noMatches")} />
        ) : (
          <section aria-label={t("peopleLabel", { company: name(chosen) })}>
            <p className="mb-3 text-muted-foreground">
              {t("peopleCount", { count: persons.length })} · <Day value={asOf} />
            </p>
            <PeopleTree persons={persons} ar={ar} />
          </section>
        )}
      </>
    );
  }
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
      <ChartNav t={t} companies={companies} chosen={chosen?.id} people={false} href={href} name={name} />
      {!chosen || active.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <section aria-label={t("treeLabel", { company: name(chosen) })}>{branch(null)}</section>
      )}
    </>
  );
}

type Company = { id: string; nameAr: string; nameEn: string };

/** Company choice and the structure / people switch, as links (each view is a URL). */
function ChartNav({
  t,
  companies,
  chosen,
  people,
  href,
  name,
}: {
  t: (key: string) => string;
  companies: Company[];
  chosen: string | undefined;
  people: boolean;
  href: (over: { company?: string; view?: string }) => string;
  name: (o: { nameAr: string; nameEn: string }) => string;
}) {
  const pill = (current: boolean) =>
    current
      ? "inline-flex h-9 items-center rounded-md bg-primary px-3 font-medium text-primary-foreground"
      : "inline-flex h-9 items-center rounded-md border bg-card px-3 hover:bg-muted";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {companies.length > 1 ? (
        <nav aria-label={t("companiesLabel")}>
          <ul className="flex flex-wrap gap-2">
            {companies.map((c) => (
              <li key={c.id}>
                <Link
                  href={href({ company: c.id })}
                  aria-current={c.id === chosen ? "page" : undefined}
                  className={pill(c.id === chosen)}
                >
                  {name(c)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : (
        <span />
      )}
      {chosen ? (
        <nav aria-label={t("viewLabel")}>
          <ul className="flex gap-2">
            <li>
              <Link
                href={href({ view: "structure" })}
                aria-current={!people ? "page" : undefined}
                className={pill(!people)}
              >
                {t("viewStructure")}
              </Link>
            </li>
            <li>
              <Link href={href({ view: "people" })} aria-current={people ? "page" : undefined} className={pill(people)}>
                {t("viewPeople")}
              </Link>
            </li>
          </ul>
        </nav>
      ) : null}
    </div>
  );
}

/** People by reporting line: each person under their manager on the date. */
function PeopleTree({ persons, ar }: { persons: ChartPerson[]; ar: boolean }) {
  // Filtered out managers leave their reports at the top of the chart.
  const shown = new Set(persons.map((p) => p.id));
  const below = new Map<string | null, ChartPerson[]>();
  for (const p of persons) {
    const managerId = p.managerId && shown.has(p.managerId) ? p.managerId : null;
    below.set(managerId, [...(below.get(managerId) ?? []), p]);
  }
  const seen = new Set<string>();
  const level = (managerId: string | null, depth: number): React.ReactNode => {
    const nodes = (below.get(managerId) ?? []).filter((p) => !seen.has(p.id));
    if (nodes.length === 0 || depth > 50) return null;
    nodes.forEach((p) => seen.add(p.id));
    return (
      <ul className={managerId ? "ms-4 flex flex-col gap-2 border-s ps-4" : "flex flex-col gap-2"}>
        {nodes.map((p) => (
          <li key={p.id} className="flex flex-col gap-2">
            <div className="flex flex-col rounded-md border bg-card px-3 py-2">
              <span className="font-medium">
                {ar ? p.nameAr : p.nameEn} <bdi className="text-caption text-muted-foreground tabular">{p.number}</bdi>
              </span>
              <span className="text-caption text-muted-foreground">
                {[p.designation, p.department]
                  .filter((x): x is { nameAr: string; nameEn: string } => x !== null)
                  .map((x) => (ar ? x.nameAr : x.nameEn))
                  .join(" · ")}
              </span>
            </div>
            {level(p.id, depth + 1)}
          </li>
        ))}
      </ul>
    );
  };
  return <>{level(null, 0)}</>;
}
