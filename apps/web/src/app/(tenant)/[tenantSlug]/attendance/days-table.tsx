import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { LockIcon } from "lucide-react";
import type * as React from "react";
import { getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import type { DayView } from "@/server/dal/attendance/days";
import { getFormatter } from "@/server/format";
import { VoidPunchDialog } from "./attendance-forms";
import { DayStatus, Minutes, PunchFlags, PunchLine } from "./parts";

/**
 * An employee's days, newest first, each with its punches (MODULES G). `voidSlug`: HR may void
 * punches (attendance.manual.create); locked days (payroll) are read only.
 */
export async function DaysTable({
  days,
  voidSlug,
  rowAction,
}: {
  days: DayView[];
  voidSlug?: string;
  /** Something to do about a day (the employee's own: request a correction). */
  rowAction?: (day: DayView) => React.ReactNode;
}) {
  const t = await getTranslations("attendance");
  const f = await getFormatter();
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("days.date")}</TableHead>
            <TableHead>{t("days.statusHead")}</TableHead>
            <TableHead>{t("days.worked")}</TableHead>
            <TableHead>{t("days.late")}</TableHead>
            <TableHead>{t("days.early")}</TableHead>
            <TableHead>{t("days.overtime")}</TableHead>
            <TableHead>{t("days.punches")}</TableHead>
            {rowAction ? (
              <TableHead>
                <span className="sr-only">{t("days.actions")}</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {days.map((d) => (
            <TableRow key={d.date} className="align-top">
              <TableCell className="whitespace-nowrap">
                <Day value={d.date} />
                {d.locked ? (
                  <span className="ms-1 inline-flex items-center gap-1 text-caption text-muted-foreground">
                    <LockIcon className="size-3.5" aria-hidden />
                    {t("days.locked")}
                  </span>
                ) : null}
              </TableCell>
              <TableCell>
                <DayStatus status={d.status} />
              </TableCell>
              <TableCell>
                <Minutes value={d.workedMinutes} />
                {d.scheduledMinutes > 0 ? (
                  <span className="block text-caption text-muted-foreground">
                    {t("days.of", { minutes: f.number(d.scheduledMinutes) })}
                  </span>
                ) : null}
              </TableCell>
              <TableCell>
                <Minutes value={d.lateMinutes} />
              </TableCell>
              <TableCell>
                <Minutes value={d.earlyMinutes} />
              </TableCell>
              <TableCell>
                <Minutes value={d.overtimeCandidateMinutes} />
              </TableCell>
              <TableCell>
                {d.events.length === 0 ? (
                  <span className="text-muted-foreground">{t("days.noPunches")}</span>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {d.events.map((e) => (
                      <li key={e.id} className="flex flex-wrap items-center gap-1.5">
                        <PunchLine event={e} workDate={d.date} />
                        <PunchFlags event={e} />
                        {e.note ? <span className="text-caption text-muted-foreground">“{e.note}”</span> : null}
                        {e.voided && e.voidReason ? (
                          <span className="text-caption text-muted-foreground">
                            {t("days.voidReason", { reason: e.voidReason })}
                          </span>
                        ) : null}
                        {voidSlug && !e.voided && !d.locked ? (
                          <VoidPunchDialog
                            slug={voidSlug}
                            eventId={e.id}
                            label={`${t(`punch.${e.type}`)} ${f.dateTime(e.at)}`}
                          />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
                {d.status === "incomplete" ? (
                  <Badge variant="warning" className="mt-1">
                    {t("days.missingPunch")}
                  </Badge>
                ) : null}
              </TableCell>
              {rowAction ? <TableCell>{rowAction(d)}</TableCell> : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
