import { Badge } from "@dmhr/ui/components/badge";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { listCalendars } from "@/server/dal/organization/calendars";
import { allows } from "@/server/context";
import { can } from "@dmhr/permissions";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CalendarDialog } from "../../calendar-controls";
import { ActiveToggle } from "../../org-ui";
import { WeekDays } from "./week-days";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("organization.tabs"))("calendars") };
}

/** Work calendars (MODULES C): working days and holidays; one default per company. */
export default async function CalendarsPage({ params }: PageProps<"/[tenantSlug]/organization/[companyId]/calendars">) {
  const { tenantSlug, companyId } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const { companyWorkWeek, calendars } = await pageRead(listCalendars(appDb(), ctx, companyId));
  const t = await getTranslations("organization");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const base = `/${slug}/organization/${companyId}/calendars`;
  const manage = allows(ctx, "org.calendar.manage") && can(ctx.access, "org.calendar.manage", { companyId });
  return (
    <section aria-labelledby="calendars-h" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="calendars-h" className="text-h2 font-semibold">
          {t("tabs.calendars")}
        </h2>
        {manage ? <CalendarDialog slug={slug} companyId={companyId} companyWorkWeek={companyWorkWeek} /> : null}
      </div>
      <ul className="flex flex-col divide-y rounded-lg border bg-card">
        {calendars.map((c) => {
          const name = ar ? c.nameAr : c.nameEn;
          return (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    href={`${base}/${c.id}`}
                  >
                    {name}
                  </Link>
                  {c.isDefault ? <Badge variant="info">{t("calendar.default")}</Badge> : null}
                  {c.active ? null : <Badge variant="neutral">{t("inactive")}</Badge>}
                </span>
                <span className="text-caption text-muted-foreground">
                  <WeekDays days={c.workWeekOverride ?? companyWorkWeek} />
                  {c.workWeekOverride ? "" : ` · ${t("calendar.companyWeek")}`}
                  {" · "}
                  {t("calendar.branches", { count: c.branchCount })}
                </span>
              </span>
              {manage ? (
                <span className="flex items-center gap-1">
                  <CalendarDialog slug={slug} companyId={companyId} companyWorkWeek={companyWorkWeek} calendar={c} />
                  {c.isDefault ? null : (
                    <ActiveToggle slug={slug} kind="calendar" id={c.id} active={c.active} name={name} />
                  )}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
