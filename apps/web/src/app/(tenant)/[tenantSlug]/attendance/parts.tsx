import { addDays, localDate } from "@dmhr/business-logic";
import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { getTranslations } from "next-intl/server";
import type { EventView } from "@/server/dal/attendance/days";
import { DISPLAY_TIME_ZONE, getFormatter } from "@/server/format";

// Display parts shared by the attendance pages (server components).

type Variant = "success" | "warning" | "danger" | "info" | "neutral";

/** A day's status (attendance_day, or the board's view of it) → status pill (DESIGN_SYSTEM §6). */
const DAY_VARIANT: Record<string, Variant> = {
  present: "success",
  late: "warning",
  partial: "warning",
  incomplete: "warning",
  absent: "danger",
  not_in: "neutral",
  leave: "info",
  holiday: "info",
  rest_day: "neutral",
  unscheduled: "neutral",
};

export async function DayStatus({ status }: { status: string | null }) {
  const t = await getTranslations("attendance.status");
  const key = status ?? "open";
  return <Badge variant={DAY_VARIANT[key] ?? "neutral"}>{t(key)}</Badge>;
}

export const REQUEST_VARIANT: Record<string, Variant> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
};

/** "7 h 30 min": minutes as hours and minutes, in the reader's digits. */
export async function Minutes({ value }: { value: number }) {
  if (value === 0) return <span className="text-muted-foreground">—</span>;
  const t = await getTranslations("attendance");
  const f = await getFormatter();
  const h = Math.floor(value / 60);
  const m = value % 60;
  const text =
    h === 0
      ? t("duration.minutes", { m: f.number(m) })
      : m === 0
        ? t("duration.hours", { h: f.number(h) })
        : t("duration.both", { h: f.number(h), m: f.number(m) });
  return <bdi className="tabular whitespace-nowrap">{text}</bdi>;
}

/** A punch's time of day ("08:05"), with the full date and time for assistive technology. */
export async function Clock({ value }: { value: Date | null }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const f = await getFormatter();
  return (
    <bdi className="tabular">
      <time dateTime={value.toISOString()} title={f.dateTime(value)}>
        {f.time(value)}
      </time>
    </bdi>
  );
}

/** One punch: type, time and how it was made; flagged or voided punches say so in words. */
export async function PunchLine({ event, workDate }: { event: EventView; workDate: string }) {
  const t = await getTranslations("attendance");
  const f = await getFormatter();
  // A night shift's check-out falls on the next calendar day: show that date too.
  const otherDay = localDate(event.at, DISPLAY_TIME_ZONE) !== workDate;
  return (
    <span className={event.voided ? "text-muted-foreground line-through" : undefined}>
      {t(`punch.${event.type}`)} <Clock value={event.at} />
      {otherDay ? <span className="text-caption text-muted-foreground"> ({f.date(event.at)})</span> : null}
      <span className="text-caption text-muted-foreground"> · {t(`method.${event.method}`)}</span>
    </span>
  );
}

/** Flags of a punch, in words (colour only reinforces). */
export async function PunchFlags({ event }: { event: EventView }) {
  const t = await getTranslations("attendance.flags");
  return (
    <>
      {event.voided ? <Badge variant="neutral">{t("voided")}</Badge> : null}
      {!event.voided && event.review === "pending" ? <Badge variant="warning">{t("pendingReview")}</Badge> : null}
      {event.review === "accepted" ? <Badge variant="info">{t("accepted")}</Badge> : null}
      {event.outOfFence ? <Badge variant="warning">{t("outOfFence")}</Badge> : null}
      {event.mockLocation ? <Badge variant="danger">{t("mockLocation")}</Badge> : null}
    </>
  );
}

/** A month "YYYY-MM" (default: today's) → its first and last day, and the months around it. */
export function monthRange(month: string | null, today: string) {
  const m = month ?? today.slice(0, 7);
  const from = `${m}-01`;
  const next = addDays(from, 32).slice(0, 7);
  const to = addDays(`${next}-01`, -1);
  const prev = addDays(from, -1).slice(0, 7);
  return { month: m, from, to, prev, next, current: m === today.slice(0, 7) };
}

/** The month's name with links to the months around it (no month after the current one). */
export async function MonthNav({
  range,
  href,
  actions,
}: {
  range: ReturnType<typeof monthRange>;
  href: (month: string) => string;
  actions?: React.ReactNode;
}) {
  const t = await getTranslations("attendance");
  const f = await getFormatter();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-h2 font-semibold">{f.month(new Date(`${range.from}T12:00:00Z`))}</h2>
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label={t("monthNav")} className="flex items-center gap-1">
          <Button asChild variant="outline" size="sm">
            <Link href={href(range.prev)}>
              <ChevronLeftIcon className="rtl:rotate-180" aria-hidden />
              {t("previousMonth")}
            </Link>
          </Button>
          {!range.current ? (
            <Button asChild variant="outline" size="sm">
              <Link href={href(range.next)}>
                {t("nextMonth")}
                <ChevronRightIcon className="rtl:rotate-180" aria-hidden />
              </Link>
            </Button>
          ) : null}
        </nav>
        {actions}
      </div>
    </div>
  );
}
