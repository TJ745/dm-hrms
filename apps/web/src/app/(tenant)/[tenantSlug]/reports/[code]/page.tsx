import { Button } from "@dmhr/ui/components/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { GROUP_BY, type ReportParams, displayCell, labelOf, paramsSchema } from "@dmhr/reports";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { todayOf } from "@/server/dal/employees/access";
import { mayExport, reportFilterOptions, reportFor, viewReport } from "@/server/dal/reports";
import { appDb } from "@/server/db";
import { DomainError } from "@/server/result";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { startReportExportAction } from "../actions";
import { ExportForm } from "./export-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("reports"))("title") };
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => iso(new Date(Date.UTC(y, m, d)));

/** Preset ranges from today (MODULES Q: custom and preset ranges). */
function presets(today: string) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  const q = Math.floor(m / 3) * 3;
  return {
    thisMonth: { from: utc(y, m, 1), to: today },
    lastMonth: { from: utc(y, m - 1, 1), to: utc(y, m, 0) },
    thisQuarter: { from: utc(y, q, 1), to: today },
    thisYear: { from: utc(y, 0, 1), to: today },
    last12Months: { from: utc(y, m - 11, 1), to: today },
    next90Days: { from: today, to: iso(new Date(Date.parse(`${today}T00:00:00Z`) + 89 * 86_400_000)) },
  };
}

/** One report (MODULES Q): filters, a page of rows with totals, and Excel or PDF export (D79). */
export default async function ReportPage({ params, searchParams }: PageProps<"/[tenantSlug]/reports/[code]">) {
  const { tenantSlug, code } = await params;
  const ctx = await getTenantContext(tenantSlug);
  let def;
  try {
    def = reportFor(ctx, code);
  } catch (error) {
    if (error instanceof DomainError) notFound();
    throw error;
  }
  const sp = await searchParams;
  const today = todayOf(ctx);
  const ranges = presets(today);
  const to = first(sp.to) ?? today;
  const raw = {
    from: def.period === "range" ? (first(sp.from) ?? ranges.thisMonth.from) : to,
    to,
    companyId: first(sp.companyId),
    branchId: first(sp.branchId),
    departmentId: first(sp.departmentId),
    groupBy: def.groupBy ? (first(sp.groupBy) ?? def.groupBy[0]) : undefined,
  };
  const parsed = paramsSchema.safeParse(raw);
  const query: ReportParams = parsed.success
    ? parsed.data
    : { from: ranges.thisMonth.from, to: today, groupBy: raw.groupBy as never };
  const page = Math.max(1, Number(first(sp.page)) || 1);
  const locale = (await getLocale()) === "ar" ? "ar" : "en";
  const [result, options] = await Promise.all([
    pageRead(viewReport(appDb(), ctx, { code, params: query, page, locale })),
    pageRead(reportFilterOptions(appDb(), ctx, def)),
  ]);
  const t = await getTranslations("reports");
  const base = `/${ctx.tenantSlug}/reports/${code}`;
  const href = (over: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...query, ...over })) if (v !== undefined && v !== "") q.set(k, String(v));
    return `${base}?${q.toString()}`;
  };
  const numeric = (kind: string) => kind !== "text" && kind !== "date";
  const name = (o: { nameAr: string; nameEn: string }) => (locale === "ar" ? o.nameAr : o.nameEn);
  const select = "h-9 rounded-md border bg-background px-2";
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${ctx.tenantSlug}/reports`}>
        {t("back")}
      </Link>
      <PageHeader
        title={labelOf(def.title, locale)}
        description={t(`periods.${def.period}`)}
        actions={
          mayExport(ctx) && result.rowCount > 0 ? (
            <ExportForm
              action={startReportExportAction.bind(null, ctx.tenantSlug)}
              fields={{
                code,
                from: query.from,
                to: query.to,
                companyId: query.companyId,
                branchId: query.branchId,
                departmentId: query.departmentId,
                groupBy: query.groupBy,
              }}
            />
          ) : null
        }
      />
      <form method="get" className="flex flex-wrap items-end gap-3">
        {def.period === "range" ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{t("filters.from")}</span>
            <input type="date" name="from" dir="ltr" defaultValue={query.from} className={select} />
          </label>
        ) : null}
        {def.period !== "now" ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{def.period === "range" ? t("filters.to") : t("filters.asOf")}</span>
            <input type="date" name="to" dir="ltr" defaultValue={query.to} className={select} />
          </label>
        ) : null}
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t("filters.company")}</span>
          <select name="companyId" defaultValue={query.companyId ?? ""} className={select}>
            <option value="">{t("filters.all")}</option>
            {options.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {name(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t("filters.branch")}</span>
          <select name="branchId" defaultValue={query.branchId ?? ""} className={select}>
            <option value="">{t("filters.all")}</option>
            {options.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {name(b)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t("filters.department")}</span>
          <select name="departmentId" defaultValue={query.departmentId ?? ""} className={select}>
            <option value="">{t("filters.all")}</option>
            {options.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {name(d)}
              </option>
            ))}
          </select>
        </label>
        {def.groupBy ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{t("filters.groupBy")}</span>
            <select name="groupBy" defaultValue={query.groupBy} className={select}>
              {GROUP_BY.filter((g) => def.groupBy!.includes(g)).map((g) => (
                <option key={g} value={g}>
                  {t(`groupBy.${g}`)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button type="submit">{t("filters.show")}</Button>
      </form>
      {def.period === "range" ? (
        <nav aria-label={t("filters.presets")} className="flex flex-wrap gap-2">
          {Object.entries(ranges).map(([k, r]) => (
            <Button key={k} asChild variant="ghost" size="sm">
              <Link href={href({ ...r, page: undefined })}>{t(`presets.${k}`)}</Link>
            </Button>
          ))}
        </nav>
      ) : null}
      {!parsed.success ? (
        <p role="alert" className="text-danger">
          {t("filters.rangeError")}
        </p>
      ) : null}
      {result.truncated ? (
        <p role="status" className="text-warning">
          {t("truncated")}
        </p>
      ) : null}
      {result.rowCount === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <>
          <p className="text-muted-foreground">{t("rowCount", { count: result.rowCount })}</p>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  {result.columns.map((c) => (
                    <TableHead key={c.key} className={numeric(c.kind) ? "text-end" : undefined}>
                      {labelOf(c.label, locale)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.rows.map((r, i) => (
                  <TableRow key={i}>
                    {result.columns.map((c) => (
                      <TableCell key={c.key} className={numeric(c.kind) ? "text-end tabular" : undefined}>
                        {numeric(c.kind) || c.kind === "date" ? (
                          <bdi>{displayCell(c, r[c.key] ?? null, locale)}</bdi>
                        ) : (
                          displayCell(c, r[c.key] ?? null, locale)
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
              {result.totals ? (
                <TableFooter>
                  <TableRow>
                    {result.columns.map((c, i) => (
                      <TableCell
                        key={c.key}
                        className={numeric(c.kind) ? "text-end tabular font-semibold" : "font-semibold"}
                      >
                        {c.key in result.totals! ? (
                          <bdi>{displayCell(c, result.totals![c.key] ?? null, locale)}</bdi>
                        ) : i === 0 ? (
                          t("total")
                        ) : null}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableFooter>
              ) : null}
            </Table>
          </div>
          <Pager page={result.page} hasMore={result.hasMore} href={(p) => href({ page: p })} />
        </>
      )}
    </>
  );
}
