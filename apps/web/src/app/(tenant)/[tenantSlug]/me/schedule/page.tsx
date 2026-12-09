import { addDays } from "@dmhr/business-logic";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { usable } from "@/server/context";
import { mySchedule } from "@/server/dal/attendance/schedules";
import { todayOf } from "@/server/dal/employees/access";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { AssignmentsTable } from "../../shifts/assignments";
import { gridColumns } from "../../shifts/load";
import { ScheduleGrid } from "../../shifts/schedule-grid";
import { loadMe } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("me"))("scheduleTitle") };
}

const WEEKS = 4;

/** The employee's own schedule (D46): the coming weeks and what they come from. */
export default async function MySchedulePage({ params }: PageProps<"/[tenantSlug]/me/schedule">) {
  const { tenantSlug } = await params;
  const { ctx, employee } = await loadMe(tenantSlug);
  if (!employee) return null;
  if (!usable(ctx, "self.attendance.view")) notFound();
  const today = todayOf(ctx);
  const from = addDays(today, -new Date(`${today}T00:00:00Z`).getUTCDay());
  const to = addDays(from, WEEKS * 7 - 1);
  const schedule = await pageRead(mySchedule(appDb(), ctx, { from, to }));
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const columns = await gridColumns(dates, today);
  const t = await getTranslations("shifts");
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="weeks-h" className="flex flex-col gap-3">
        <h2 id="weeks-h" className="text-h3 font-semibold">
          {t("employee.coming", { weeks: WEEKS })}
        </h2>
        <ScheduleGrid
          slug={ctx.tenantSlug}
          columns={columns}
          rows={schedule.rows}
          legend={schedule.legend}
          linkRows={false}
        />
      </section>
      <section aria-labelledby="assignments-h" className="flex flex-col gap-3">
        <h2 id="assignments-h" className="text-h3 font-semibold">
          {t("assignments.title")}
        </h2>
        <AssignmentsTable items={schedule.assignments} canManage={false} today={today} />
      </section>
    </div>
  );
}
