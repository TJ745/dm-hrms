import { addDays } from "@dmhr/business-logic";
import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { cn } from "@dmhr/ui/lib/utils";
import { boardQuery } from "@dmhr/validation";
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import { EmptyState } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { BOARD_STATUSES, attendanceBoard } from "@/server/dal/attendance/days";
import { attendanceOptions } from "@/server/dal/attendance/options";
import { todayOf } from "@/server/dal/employees/access";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { Clock, DayStatus, Minutes } from "./parts";
import { attendanceTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("attendance"))("title") };
}

/** The daily board (MODULES G): who is in, late, absent or off on a date, with counts. */
export default async function AttendanceBoardPage({ params, searchParams }: PageProps<"/[tenantSlug]/attendance">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const tabs = attendanceTabs(ctx);
  const base = `/${ctx.tenantSlug}/attendance`;
  if (!tabs.board) redirect(tabs.reviews ? `${base}/reviews` : `${base}/overtime`);
  const query = boardQuery.parse(await searchParams);
  const today = todayOf(ctx);
  const date = query.date && query.date <= addDays(today, 1) ? query.date : today;
  const db = appDb();
  const [board, options] = await pageRead(
    Promise.all([
      attendanceBoard(db, ctx, {
        date,
        companyId: query.companyId ?? undefined,
        branchId: query.branchId ?? undefined,
        departmentId: query.departmentId ?? undefined,
        status: query.status ?? undefined,
        page: query.page,
      }),
      attendanceOptions(db, ctx, ["attendance.view"]),
    ]),
  );
  const t = await getTranslations("attendance");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const href = (over: { date?: string; status?: string | null; page?: number }) => {
    const p = new URLSearchParams();
    const d = over.date ?? date;
    if (d !== today) p.set("date", d);
    for (const k of ["companyId", "branchId", "departmentId"] as const) if (query[k]) p.set(k, query[k]!);
    const status = over.status === undefined ? query.status : over.status;
    if (status) p.set("status", status);
    if (over.page && over.page > 1) p.set("page", String(over.page));
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };
  const total = BOARD_STATUSES.reduce((n, s) => n + board.counts[s], 0);
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-h2 font-semibold">
          <Day value={date} />
        </h2>
        <nav aria-label={t("board.dateNav")} className="flex items-center gap-1">
          <Button asChild variant="outline" size="sm">
            <Link href={href({ date: addDays(date, -1), page: 1 })}>
              <ChevronLeftIcon className="rtl:rotate-180" aria-hidden />
              {t("board.previousDay")}
            </Link>
          </Button>
          {date !== today ? (
            <Button asChild variant="outline" size="sm">
              <Link href={href({ date: today, page: 1 })}>{t("board.today")}</Link>
            </Button>
          ) : null}
          {date < today ? (
            <Button asChild variant="outline" size="sm">
              <Link href={href({ date: addDays(date, 1), page: 1 })}>
                {t("board.nextDay")}
                <ChevronRightIcon className="rtl:rotate-180" aria-hidden />
              </Link>
            </Button>
          ) : null}
        </nav>
      </div>

      <form className="flex flex-wrap items-end gap-2" role="search" aria-label={t("board.filter")}>
        <label className="flex flex-col gap-1.5">
          <span className="text-caption text-muted-foreground">{t("board.date")}</span>
          <input
            type="date"
            name="date"
            dir="ltr"
            defaultValue={date}
            max={addDays(today, 1)}
            className="h-9 rounded-md border bg-card px-2"
          />
        </label>
        {options.companies.length > 1 ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-caption text-muted-foreground">{t("board.company")}</span>
            <select
              name="companyId"
              defaultValue={query.companyId ?? ""}
              className="h-9 rounded-md border bg-card px-2"
            >
              <option value="">{t("board.all")}</option>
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
            <span className="text-caption text-muted-foreground">{t("board.branch")}</span>
            <select name="branchId" defaultValue={query.branchId ?? ""} className="h-9 rounded-md border bg-card px-2">
              <option value="">{t("board.all")}</option>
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
            <span className="text-caption text-muted-foreground">{t("board.department")}</span>
            <select
              name="departmentId"
              defaultValue={query.departmentId ?? ""}
              className="h-9 rounded-md border bg-card px-2"
            >
              <option value="">{t("board.all")}</option>
              {options.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {name(d)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {query.status ? <input type="hidden" name="status" value={query.status} /> : null}
        <Button type="submit" variant="outline">
          <SearchIcon aria-hidden />
          {t("board.apply")}
        </Button>
      </form>

      <nav aria-label={t("board.statuses")} className="overflow-x-auto border-b">
        <ul className="flex gap-1">
          {[null, ...BOARD_STATUSES].map((s) => {
            const current = (query.status ?? null) === s;
            const count = s === null ? total : board.counts[s];
            if (s !== null && count === 0 && !current) return null;
            return (
              <li key={s ?? "all"}>
                <Link
                  href={href({ status: s, page: 1 })}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "inline-flex h-10 items-center gap-2 border-b-2 px-3 whitespace-nowrap text-muted-foreground hover:text-foreground",
                    current ? "border-primary font-medium text-foreground" : "border-transparent",
                  )}
                >
                  {s === null ? t("board.everyone") : t(`status.${s}`)}
                  <span className="min-w-6 rounded-sm bg-muted px-1.5 text-center text-caption tabular">
                    {f.number(count)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {board.rows.length === 0 ? (
        <EmptyState title={t("board.empty")} body={t("board.emptyBody")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("board.employee")}</TableHead>
                <TableHead>{t("board.statusHead")}</TableHead>
                <TableHead>{t("board.shift")}</TableHead>
                <TableHead>{t("board.in")}</TableHead>
                <TableHead>{t("board.out")}</TableHead>
                <TableHead>{t("board.late")}</TableHead>
                <TableHead>{t("board.worked")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("board.notes")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {board.rows.map((r) => (
                <TableRow key={r.employeeId}>
                  <TableCell>
                    <Link
                      className="font-medium text-primary underline-offset-4 hover:underline"
                      href={`/${ctx.tenantSlug}/employees/${r.employeeId}/attendance?month=${date.slice(0, 7)}`}
                    >
                      {name(r)}
                    </Link>{" "}
                    <bdi className="text-muted-foreground tabular">({r.employeeNumber})</bdi>
                  </TableCell>
                  <TableCell>
                    <DayStatus status={r.status} />
                  </TableCell>
                  <TableCell>
                    {r.shiftTimes ? (
                      <bdi dir="ltr" className="tabular whitespace-nowrap">
                        {r.shiftTimes}
                      </bdi>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Clock value={r.firstIn} />
                  </TableCell>
                  <TableCell>
                    <Clock value={r.lastOut} />
                  </TableCell>
                  <TableCell>
                    <Minutes value={r.lateMinutes} />
                  </TableCell>
                  <TableCell>
                    <Minutes value={r.workedMinutes} />
                  </TableCell>
                  <TableCell className="flex flex-wrap gap-1">
                    {r.open ? <Badge variant="info">{t("board.stillIn")}</Badge> : null}
                    {r.pendingReview > 0 ? (
                      <Badge variant="warning">{t("board.pendingReview", { count: r.pendingReview })}</Badge>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager page={query.page} hasMore={board.hasMore} href={(p) => href({ page: p })} />
    </div>
  );
}
