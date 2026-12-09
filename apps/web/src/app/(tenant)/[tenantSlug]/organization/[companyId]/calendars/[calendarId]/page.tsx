import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { uuid } from "@dmhr/validation";
import { localDate } from "@dmhr/business-logic";
import { getCalendar } from "@/server/dal/organization/calendars";
import { allows } from "@/server/context";
import { can } from "@dmhr/permissions";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { DeleteHolidayButton, HolidayDialog, HolidayPresetDialog } from "../../../calendar-controls";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.calendar"))("detailTitle") };
}

/** One calendar's holidays in a year (MODULES C), with the yearly Saudi preset (D43). */
export default async function CalendarPage({
  params,
  searchParams,
}: PageProps<"/[tenantSlug]/organization/[companyId]/calendars/[calendarId]">) {
  const { tenantSlug, companyId, calendarId } = await params;
  if (!uuid.safeParse(calendarId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const thisYear = Number(localDate(ctx.now(), "Asia/Riyadh").slice(0, 4));
  const { year: yearParam } = await searchParams;
  const parsed = typeof yearParam === "string" ? Number(yearParam) : thisYear;
  const year = Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100 ? parsed : thisYear;
  const cal = await pageRead(getCalendar(appDb(), ctx, calendarId, year));
  if (cal.companyId !== companyId) notFound();
  const t = await getTranslations("organization");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const base = `/${slug}/organization/${companyId}/calendars`;
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);
  const manage = allows(ctx, "org.calendar.manage") && can(ctx.access, "org.calendar.manage", { companyId });

  return (
    <section aria-labelledby="calendar-h" className="flex flex-col gap-4">
      <Link className="text-primary underline-offset-4 hover:underline" href={base}>
        {t("calendar.back")}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="calendar-h" className="text-h2 font-semibold">
          {name(cal)}
        </h2>
        {cal.isDefault ? <Badge variant="info">{t("calendar.default")}</Badge> : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t("holiday.yearsLabel")} className="flex items-center gap-2">
          <Link
            className="rounded-md border bg-card px-3 py-1.5 hover:bg-muted"
            href={`${base}/${cal.id}?year=${year - 1}`}
          >
            <bdi>{year - 1}</bdi>
          </Link>
          <span className="px-2 font-semibold tabular" aria-current="page">
            <bdi>{year}</bdi>
          </span>
          <Link
            className="rounded-md border bg-card px-3 py-1.5 hover:bg-muted"
            href={`${base}/${cal.id}?year=${year + 1}`}
          >
            <bdi>{year + 1}</bdi>
          </Link>
        </nav>
        {manage ? (
          <div className="flex flex-wrap gap-2">
            <HolidayPresetDialog slug={slug} calendarId={cal.id} year={year} />
            <HolidayDialog slug={slug} calendarId={cal.id} />
          </div>
        ) : null}
      </div>
      {cal.holidays.length === 0 ? (
        <p className="text-muted-foreground">{t("holiday.none", { year })}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("holiday.name")}</TableHead>
                <TableHead>{t("holiday.from")}</TableHead>
                <TableHead>{t("holiday.to")}</TableHead>
                <TableHead>{t("holiday.kind")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cal.holidays.map((h) => (
                <TableRow key={h.id}>
                  <TableCell>{name(h)}</TableCell>
                  <TableCell>
                    <bdi className="tabular">{h.dateFrom}</bdi>
                  </TableCell>
                  <TableCell>
                    <bdi className="tabular">{h.dateTo}</bdi>
                  </TableCell>
                  <TableCell>
                    <Badge variant={h.kind === "public" ? "info" : "neutral"}>{t(`holiday.kinds.${h.kind}`)}</Badge>
                  </TableCell>
                  <TableCell className="text-end">
                    {manage ? (
                      <div className="flex justify-end gap-1">
                        <HolidayDialog slug={slug} calendarId={cal.id} holiday={h} />
                        <DeleteHolidayButton slug={slug} holidayId={h.id} name={name(h)} />
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
