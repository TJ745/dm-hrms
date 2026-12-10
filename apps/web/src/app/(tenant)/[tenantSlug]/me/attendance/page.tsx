import { formatClock, localDate } from "@dmhr/business-logic";
import { Badge } from "@dmhr/ui/components/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { monthQuery } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ConfirmAction } from "@/components/confirm-action";
import { Day } from "@/components/dates";
import { EmptyState } from "@/components/page-header";
import { usable } from "@/server/context";
import { myCorrections } from "@/server/dal/attendance/corrections";
import { type DayView, myDays, myToday } from "@/server/dal/attendance/days";
import { employeeOvertime } from "@/server/dal/attendance/overtime";
import { appDb } from "@/server/db";
import { DISPLAY_TIME_ZONE } from "@/server/format";
import { pageRead } from "@/server/tenant-context";
import { OvertimeRequestDialog } from "../../attendance/attendance-forms";
import { DaysTable } from "../../attendance/days-table";
import { OvertimeTable } from "../../attendance/overtime/table";
import { MonthNav, PunchFlags, PunchLine, REQUEST_VARIANT, monthRange } from "../../attendance/parts";
import { loadMe } from "../load";
import { cancelCorrectionAction } from "./actions";
import { CorrectionDialog, type PunchDraft } from "./correction-dialog";
import { PunchCard } from "./punch-card";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("me.attendance"))("title") };
}

const clockFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: DISPLAY_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** A day's counted punches as a correction's starting point. */
function draftOf(day: DayView): PunchDraft[] {
  return day.events
    .filter((e) => !e.voided && e.review !== "pending")
    .map((e) => ({
      type: e.type,
      time: clockFmt.format(e.at),
      nextDay: localDate(e.at, DISPLAY_TIME_ZONE) > day.date,
    }));
}

/** What usually comes next after the day's last counted punch. */
function nextPunch(day: DayView | undefined): "check_in" | "check_out" | "break_start" | "break_end" {
  const last = day?.events.filter((e) => !e.voided).at(-1);
  if (!last || last.type === "check_out") return "check_in";
  if (last.type === "break_start") return "break_end";
  return "check_out";
}

/** The employee's own attendance (D46, MODULES G): punch, see the days, ask for corrections. */
export default async function MyAttendancePage({ params, searchParams }: PageProps<"/[tenantSlug]/me/attendance">) {
  const { tenantSlug } = await params;
  const { ctx, employee } = await loadMe(tenantSlug);
  if (!employee) return null;
  if (!usable(ctx, "self.attendance.view")) notFound();
  const query = monthQuery.parse(await searchParams);
  const db = appDb();
  const now = await pageRead(myToday(db, ctx));
  const range = monthRange(query.month, now.today);
  const to = range.to < now.today ? range.to : now.today;
  const canCorrect = usable(ctx, "self.attendance.correction");
  const timeOff = ctx.access.enabledModules.has("leave");
  const [days, corrections, overtime] = await pageRead(
    Promise.all([
      myDays(db, ctx, { from: range.from, to }),
      myCorrections(db, ctx),
      employeeOvertime(db, ctx, null, { from: range.from, to: range.to }),
    ]),
  );
  const t = await getTranslations("me.attendance");
  const ta = await getTranslations("attendance");
  const slug = ctx.tenantSlug;
  const today = now.days.find((d) => d.date === now.today);
  const webAllowed = (now.settings?.allowedMethods ?? []).includes("web") && usable(ctx, "self.attendance.punch");
  const schedule = now.schedule;
  const base = `/${slug}/me/attendance`;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>
              {t("today")} · <Day value={now.today} />
            </h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p>
            {schedule?.kind === "working" ? (
              <>
                {t("scheduled")}{" "}
                <bdi dir="ltr" className="font-medium tabular">
                  {schedule.rules.segments.map((s) => `${formatClock(s.start)}–${formatClock(s.end)}`).join(" · ")}
                </bdi>
              </>
            ) : (
              t(`dayKind.${schedule?.kind ?? "unscheduled"}`)
            )}
          </p>
          {today && today.events.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {today.events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-1.5">
                  <PunchLine event={e} workDate={today.date} />
                  <PunchFlags event={e} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">{t("noPunchesToday")}</p>
          )}
          {webAllowed ? (
            <PunchCard slug={slug} suggested={nextPunch(today)} breaks={now.settings?.breakMode === "PUNCHED"} />
          ) : (
            <p className="rounded-md border border-info-border bg-info-bg p-3 text-info">{t("webOff")}</p>
          )}
        </CardContent>
      </Card>

      <section aria-labelledby="days-h" className="flex flex-col gap-3">
        <h2 id="days-h" className="sr-only">
          {t("days")}
        </h2>
        <MonthNav
          range={range}
          href={(month) => `${base}?month=${month}`}
          actions={canCorrect ? <CorrectionDialog slug={slug} max={now.today} /> : null}
        />
        {days.length === 0 ? (
          <EmptyState title={ta("days.empty")} body={t("daysEmptyBody")} />
        ) : (
          <DaysTable
            days={days}
            rowAction={
              canCorrect
                ? (d) =>
                    d.locked ? null : (
                      <CorrectionDialog
                        slug={slug}
                        workDate={d.date}
                        punches={draftOf(d)}
                        max={now.today}
                        triggerLabel={t("correction.fix")}
                      />
                    )
                : undefined
            }
          />
        )}
      </section>

      <section aria-labelledby="corr-h" className="flex flex-col gap-3">
        <h2 id="corr-h" className="text-h3 font-semibold">
          {t("correction.heading")}
        </h2>
        {corrections.length === 0 ? (
          <p className="text-muted-foreground">{t("correction.none")}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("correction.workDate")}</TableHead>
                  <TableHead>{t("correction.punches")}</TableHead>
                  <TableHead>{t("correction.reason")}</TableHead>
                  <TableHead>{t("correction.status")}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t("correction.actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {corrections.map((c) => (
                  <TableRow key={c.id} className="align-top">
                    <TableCell className="whitespace-nowrap">
                      <Day value={c.workDate} />
                    </TableCell>
                    <TableCell>
                      <ul className="flex flex-col gap-0.5">
                        {c.events.map((e, i) => (
                          <li key={i}>
                            {ta(`punch.${e.type}`)} <bdi className="tabular">{e.time}</bdi>
                            {e.nextDay ? (
                              <span className="text-caption text-muted-foreground">
                                {" "}
                                {t("correction.nextDayShort")}
                              </span>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </TableCell>
                    <TableCell className="max-w-80 whitespace-pre-line">{c.reason}</TableCell>
                    <TableCell>
                      <Badge variant={REQUEST_VARIANT[c.status] ?? "neutral"}>
                        {t(`correction.statuses.${c.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {c.status === "pending" && canCorrect ? (
                        <ConfirmAction
                          action={cancelCorrectionAction.bind(null, slug, c.id)}
                          trigger={t("correction.cancel")}
                          title={t("correction.cancelTitle")}
                          body={t("correction.cancelBody")}
                          confirm={t("correction.cancel")}
                          pending={t("correction.cancelling")}
                          done={t("correction.cancelled")}
                          destructive
                          variant="ghost"
                        />
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section aria-labelledby="ot-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="ot-h" className="text-h3 font-semibold">
            {ta("overtime.title")}
          </h2>
          {canCorrect && now.settings?.overtimeRequiresApproval ? (
            <OvertimeRequestDialog slug={slug} min={now.today} timeOff={timeOff} />
          ) : null}
        </div>
        {overtime.length === 0 ? (
          <p className="text-muted-foreground">{ta("overtime.noneThisMonth")}</p>
        ) : (
          <OvertimeTable
            slug={slug}
            items={overtime}
            showEmployee={false}
            canSubmit={canCorrect}
            self
            timeOff={timeOff}
          />
        )}
      </section>
    </div>
  );
}
