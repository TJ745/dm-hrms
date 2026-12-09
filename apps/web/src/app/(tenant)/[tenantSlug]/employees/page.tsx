import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Input } from "@dmhr/ui/components/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { EMPLOYEE_STATUSES, employeeListQuery } from "@dmhr/validation";
import { FileSpreadsheetIcon, PlusIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { allows } from "@/server/context";
import { EMPLOYEES_PAGE, listEmployees, listFilterOptions } from "@/server/dal/employees/employees";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { StatusBadge } from "./status-badge";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("employees"))("title") };
}

const SELECT = "h-9 rounded-md border bg-card px-2";

/** The employee directory (MODULES E): HR sees their scope, managers their team (limited profile). */
export default async function EmployeesPage({ params, searchParams }: PageProps<"/[tenantSlug]/employees">) {
  const { tenantSlug } = await params;
  const query = employeeListQuery.parse(await searchParams);
  const ctx = await getTenantContext(tenantSlug);
  const [list, options] = await pageRead(
    Promise.all([listEmployees(appDb(), ctx, query), listFilterOptions(appDb(), ctx)]),
  );
  const t = await getTranslations("employees");
  const ar = (await getLocale()) === "ar";
  const name = (n: { nameAr: string; nameEn: string } | null) => (n ? (ar ? n.nameAr : n.nameEn) : "—");
  const base = `/${ctx.tenantSlug}/employees`;
  const href = (page: number) => {
    const p = new URLSearchParams();
    for (const k of ["q", "companyId", "branchId", "departmentId", "status"] as const) {
      const v = query[k];
      if (v) p.set(k, v);
    }
    p.set("page", String(page));
    return `${base}?${p}`;
  };
  const hasFilters = Boolean(query.q || query.companyId || query.branchId || query.departmentId || query.status);

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <>
            {allows(ctx, "employee.import") ? (
              <Button asChild variant="outline">
                <Link href={`${base}/import`}>
                  <FileSpreadsheetIcon aria-hidden />
                  {t("importAction")}
                </Link>
              </Button>
            ) : null}
            {allows(ctx, "employee.create") ? (
              <Button asChild>
                <Link href={`${base}/new`}>
                  <PlusIcon aria-hidden />
                  {t("hireAction")}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <form className="flex flex-wrap items-end gap-2" role="search" aria-label={t("filters")}>
        <label className="flex flex-col gap-1.5">
          <span className="text-caption text-muted-foreground">{t("search")}</span>
          <Input name="q" defaultValue={query.q ?? ""} className="w-64" placeholder={t("searchHint")} />
        </label>
        {options.companies.length > 1 ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-muted-foreground">{t("fields.company")}</span>
            <select name="companyId" defaultValue={query.companyId ?? ""} className={SELECT}>
              <option value="">{t("all")}</option>
              {options.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {name(c)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {options.branches.length > 0 ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-muted-foreground">{t("fields.branch")}</span>
            <select name="branchId" defaultValue={query.branchId ?? ""} className={SELECT}>
              <option value="">{t("all")}</option>
              {options.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {name(b)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {options.departments.length > 0 ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-muted-foreground">{t("fields.department")}</span>
            <select name="departmentId" defaultValue={query.departmentId ?? ""} className={SELECT}>
              <option value="">{t("all")}</option>
              {options.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {name(d)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="flex flex-col gap-1.5">
          <span className="text-caption text-muted-foreground">{t("fields.status")}</span>
          <select name="status" defaultValue={query.status ?? "current"} className={SELECT}>
            <option value="current">{t("statusCurrent")}</option>
            {EMPLOYEE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`statuses.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="outline">
          <SearchIcon aria-hidden />
          {t("filter")}
        </Button>
      </form>

      {list.items.length === 0 ? (
        <EmptyState
          title={hasFilters ? t("emptyFiltered") : t("empty")}
          body={hasFilters ? undefined : t("emptyBody")}
        />
      ) : (
        <section aria-labelledby="employees-h" className="flex flex-col gap-3">
          <h2 id="employees-h" className="sr-only">
            {t("title")}
          </h2>
          <p className="text-muted-foreground tabular" aria-live="polite">
            {t("count", { count: list.total })}
          </p>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("fields.employeeNumber")}</TableHead>
                  <TableHead>{t("fields.name")}</TableHead>
                  <TableHead>{t("fields.designation")}</TableHead>
                  <TableHead>{t("fields.department")}</TableHead>
                  <TableHead>{t("fields.branch")}</TableHead>
                  <TableHead>{t("fields.status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.items.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>
                      <bdi className="tabular">{e.employeeNumber}</bdi>
                    </TableCell>
                    <TableCell>
                      <Link
                        className="font-medium text-primary underline-offset-4 hover:underline"
                        href={`${base}/${e.id}`}
                      >
                        {ar ? e.nameAr : e.nameEn}
                      </Link>
                      {e.limited ? (
                        <Badge variant="neutral" className="ms-2">
                          {t("team")}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell>{name(e.designation)}</TableCell>
                    <TableCell>{name(e.department)}</TableCell>
                    <TableCell>{name(e.branch)}</TableCell>
                    <TableCell>
                      <StatusBadge status={e.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}
      <Pager page={list.page} hasMore={list.page * EMPLOYEES_PAGE < list.total} href={href} />
    </>
  );
}
