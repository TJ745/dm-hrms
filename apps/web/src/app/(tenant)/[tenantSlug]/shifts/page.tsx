import { addDays } from "@dmhr/business-logic";
import { Button } from "@dmhr/ui/components/button";
import { cn } from "@dmhr/ui/lib/utils";
import { scheduleQuery } from "@dmhr/validation";
import { CalendarPlusIcon, ChevronLeftIcon, ChevronRightIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { attendanceOptions } from "@/server/dal/attendance/options";
import { scheduleGrid } from "@/server/dal/attendance/schedules";
import { todayOf } from "@/server/dal/employees/access";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { assignOptions, gridColumns } from "./load";
import { ScheduleGrid } from "./schedule-grid";
import { AssignDialog } from "./shift-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("shifts"))("title") };
}

/** The week (Sunday first) or month holding `date`. */
function spanOf(date: string, span: "week" | "month") {
  if (span === "month") {
    const from = `${date.slice(0, 7)}-01`;
    const to = addDays(`${addDays(from, 32).slice(0, 7)}-01`, -1);
    return { from, to, prev: addDays(from, -1).slice(0, 7) + "-01", next: addDays(to, 1) };
  }
  const from = addDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay());
  return { from, to: addDays(from, 6), prev: addDays(from, -7), next: addDays(from, 7) };
}

/** Who works when (MODULES H): the grid by week or month, and assigning schedules. */
export default async function SchedulePage({ params, searchParams }: PageProps<"/[tenantSlug]/shifts">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const query = scheduleQuery.parse(await searchParams);
  const today = todayOf(ctx);
  const span = spanOf(query.from ?? today, query.span);
  const dates: string[] = [];
  for (let d = span.from; d <= span.to; d = addDays(d, 1)) dates.push(d);
  const db = appDb();
  const [grid, places, assign] = await pageRead(
    Promise.all([
      scheduleGrid(db, ctx, {
        from: span.from,
        to: span.to,
        companyId: query.companyId ?? undefined,
        branchId: query.branchId ?? undefined,
        departmentId: query.departmentId ?? undefined,
        page: query.page,
      }),
      attendanceOptions(db, ctx, ["schedule.view"]),
      assignOptions(ctx),
    ]),
  );
  const columns = await gridColumns(dates, today);
  const t = await getTranslations("shifts");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const base = `/${ctx.tenantSlug}/shifts`;
  const href = (over: { from?: string; span?: "week" | "month"; page?: number }) => {
    const p = new URLSearchParams({ from: over.from ?? span.from, span: over.span ?? query.span });
    for (const k of ["companyId", "branchId", "departmentId"] as const) if (query[k]) p.set(k, query[k]!);
    if (over.page && over.page > 1) p.set("page", String(over.page));
    return `${base}?${p}`;
  };
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);
  const heading =
    query.span === "month"
      ? f.month(new Date(`${span.from}T12:00:00Z`))
      : t("grid.weekOf", {
          from: f.date(new Date(`${span.from}T12:00:00Z`)),
          to: f.date(new Date(`${span.to}T12:00:00Z`)),
        });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-h2 font-semibold">{heading}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label={t("grid.span")} className="flex rounded-md border">
            {(["week", "month"] as const).map((s) => (
              <Link
                key={s}
                href={href({ span: s, from: span.from, page: 1 })}
                aria-current={query.span === s ? "page" : undefined}
                className={cn(
                  "px-3 py-1.5 text-sm",
                  query.span === s
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`grid.spans.${s}`)}
              </Link>
            ))}
          </nav>
          <nav aria-label={t("grid.dateNav")} className="flex items-center gap-1">
            <Button asChild variant="outline" size="sm">
              <Link href={href({ from: span.prev, page: 1 })}>
                <ChevronLeftIcon className="rtl:rotate-180" aria-hidden />
                {t("grid.previous")}
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={href({ from: spanOf(today, query.span).from, page: 1 })}>{t("grid.current")}</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={href({ from: span.next, page: 1 })}>
                {t("grid.next")}
                <ChevronRightIcon className="rtl:rotate-180" aria-hidden />
              </Link>
            </Button>
          </nav>
        </div>
      </div>

      {places.companies.length + places.branches.length + places.departments.length > 0 ? (
        <form className="flex flex-wrap items-end gap-2" role="search" aria-label={t("grid.filter")}>
          <input type="hidden" name="from" value={span.from} />
          <input type="hidden" name="span" value={query.span} />
          {places.companies.length > 1 ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-caption text-muted-foreground">{t("grid.company")}</span>
              <select
                name="companyId"
                defaultValue={query.companyId ?? ""}
                className="h-9 rounded-md border bg-card px-2"
              >
                <option value="">{t("grid.all")}</option>
                {places.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {name(c)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-muted-foreground">{t("grid.branch")}</span>
            <select name="branchId" defaultValue={query.branchId ?? ""} className="h-9 rounded-md border bg-card px-2">
              <option value="">{t("grid.all")}</option>
              {places.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {name(b)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-muted-foreground">{t("grid.department")}</span>
            <select
              name="departmentId"
              defaultValue={query.departmentId ?? ""}
              className="h-9 rounded-md border bg-card px-2"
            >
              <option value="">{t("grid.all")}</option>
              {places.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {name(d)}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline">
            <SearchIcon aria-hidden />
            {t("grid.apply")}
          </Button>
        </form>
      ) : null}

      {grid.rows.length === 0 ? (
        <EmptyState
          title={t("grid.empty")}
          body={t("grid.emptyBody")}
          action={
            assign ? (
              <AssignDialog
                slug={ctx.tenantSlug}
                options={assign}
                today={today}
                trigger={
                  <>
                    <CalendarPlusIcon aria-hidden />
                    {t("grid.assign")}
                  </>
                }
              />
            ) : undefined
          }
        />
      ) : (
        <ScheduleGrid
          slug={ctx.tenantSlug}
          columns={columns}
          rows={grid.rows}
          legend={grid.legend}
          assign={assign ? { options: assign, today } : undefined}
        />
      )}
      <Pager page={query.page} hasMore={grid.hasMore} href={(p) => href({ page: p })} />
    </div>
  );
}
