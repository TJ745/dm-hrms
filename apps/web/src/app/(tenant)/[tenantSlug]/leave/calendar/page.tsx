import { addDays } from "@dmhr/business-logic";
import { Button } from "@dmhr/ui/components/button";
import { cn } from "@dmhr/ui/lib/utils";
import { leaveCalendarQuery } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows } from "@/server/context";
import { todayOf } from "@/server/dal/employees/access";
import { placementOptions } from "@/server/dal/employees/employees";
import { type CalendarEntry, leaveCalendar } from "@/server/dal/leave/views";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { MonthNav, monthRange } from "../../attendance/parts";
import { SelectField } from "../../organization/org-ui";
import { leaveTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leave"))("calendar.title") };
}

/**
 * Who is on leave in a month (MODULES I "Leave calendar"): the team for a manager; HR can narrow
 * the company view to a branch or a department. Approved and pending leave; colour only
 * reinforces the words.
 */
export default async function LeaveCalendarPage({ params, searchParams }: PageProps<"/[tenantSlug]/leave/calendar">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const tabs = leaveTabs(ctx);
  if (!tabs.calendar) notFound();
  const query = leaveCalendarQuery.parse(await searchParams);
  const today = todayOf(ctx);
  const range = monthRange(query.month, today);
  const db = appDb();
  const wide = allows(ctx, "leave.calendar.view");
  const [calendar, options] = await pageRead(
    Promise.all([
      leaveCalendar(db, ctx, {
        month: range.month,
        companyId: query.companyId,
        branchId: query.branchId,
        departmentId: query.departmentId,
      }),
      wide ? placementOptions(db, ctx, "leave.calendar.view") : Promise.resolve(null),
    ]),
  );
  const t = await getTranslations("leave.calendar");
  const ts = await getTranslations("leave.statuses");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const slug = ctx.tenantSlug;
  const base = `/${slug}/leave/calendar`;
  const filters = new URLSearchParams();
  for (const k of ["companyId", "branchId", "departmentId"] as const) if (query[k]) filters.set(k, query[k]!);
  const monthHref = (month: string) => {
    const p = new URLSearchParams(filters);
    p.set("month", month);
    return `${base}?${p}`;
  };
  const days: string[] = [];
  for (let d = calendar.from; d <= calendar.to; d = addDays(d, 1)) days.push(d);
  const people = new Map<string, { number: string; name: string; entries: CalendarEntry[] }>();
  for (const e of calendar.entries) {
    const p = people.get(e.employeeId) ?? { number: e.employeeNumber, name: ar ? e.nameAr : e.nameEn, entries: [] };
    p.entries.push(e);
    people.set(e.employeeId, p);
  }
  const weekday = new Intl.DateTimeFormat(ar ? "ar" : "en", { weekday: "narrow", timeZone: "UTC" });
  const named = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);

  return (
    <div className="flex flex-col gap-4">
      <MonthNav range={{ ...range, current: false }} href={monthHref} />
      {options ? (
        <form method="get" action={base} className="flex flex-wrap items-end gap-3" aria-label={t("filters")}>
          <input type="hidden" name="month" value={range.month} />
          <div className="w-56">
            <SelectField
              name="companyId"
              label={t("company")}
              options={options.companies.map((c) => ({ value: c.id, label: named(c) }))}
              noneLabel={t("all")}
              defaultValue={query.companyId ?? ""}
            />
          </div>
          <div className="w-56">
            <SelectField
              name="branchId"
              label={t("branch")}
              options={options.branches.map((b) => ({ value: b.id, label: `${named(b)} (${b.code})` }))}
              noneLabel={t("all")}
              defaultValue={query.branchId ?? ""}
            />
          </div>
          <div className="w-56">
            <SelectField
              name="departmentId"
              label={t("department")}
              options={options.departments.map((d) => ({ value: d.id, label: `${named(d)} (${d.code})` }))}
              noneLabel={t("all")}
              defaultValue={query.departmentId ?? ""}
            />
          </div>
          <Button type="submit" variant="outline">
            {t("apply")}
          </Button>
        </form>
      ) : null}
      {people.size === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full border-collapse text-caption">
            <caption className="sr-only">
              {t("caption", { month: f.month(new Date(`${calendar.from}T12:00:00Z`)) })}
            </caption>
            <thead>
              <tr>
                <th scope="col" className="sticky start-0 z-10 min-w-48 border-b bg-card p-2 text-start font-medium">
                  {t("employee")}
                </th>
                {days.map((d) => (
                  <th
                    key={d}
                    scope="col"
                    className={cn("min-w-8 border-b p-1 text-center font-normal", d === today && "bg-primary/10")}
                  >
                    <span className="block text-muted-foreground">{weekday.format(new Date(`${d}T12:00:00Z`))}</span>
                    <span className="tabular">{f.number(Number(d.slice(8)))}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...people.entries()].map(([id, p]) => (
                <tr key={id} className="border-b last:border-b-0">
                  <th scope="row" className="sticky start-0 z-10 bg-card p-2 text-start font-normal">
                    <span className="block">{p.name}</span>
                    <bdi className="text-muted-foreground tabular">{p.number}</bdi>
                  </th>
                  {days.map((d) => {
                    const e = p.entries.find((x) => x.startDate <= d && x.endDate >= d);
                    if (!e) return <td key={d} className={cn("p-0.5", d === today && "bg-primary/5")} />;
                    const label = `${named({ nameAr: e.typeNameAr, nameEn: e.typeNameEn })} · ${ts(e.status)}`;
                    const cell = (
                      <span
                        className={cn(
                          "flex h-7 items-center justify-center rounded-sm font-medium",
                          e.status === "approved"
                            ? "bg-info-bg text-info"
                            : "border border-dashed border-warning-border bg-warning-bg text-warning",
                        )}
                        title={label}
                      >
                        <span aria-hidden>{e.typeCode.slice(0, 2)}</span>
                        <span className="sr-only">{label}</span>
                      </span>
                    );
                    return (
                      <td key={d} className={cn("p-0.5", d === today && "bg-primary/5")}>
                        {tabs.requests ? <Link href={`/${slug}/leave/requests/${e.requestId}`}>{cell}</Link> : cell}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="flex flex-wrap items-center gap-3 text-caption text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-3 rounded-sm bg-info-bg ring-1 ring-info-border" />
          {ts("approved")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className="inline-block size-3 rounded-sm border border-dashed border-warning-border bg-warning-bg"
          />
          {ts("pending")}
        </span>
      </p>
    </div>
  );
}
