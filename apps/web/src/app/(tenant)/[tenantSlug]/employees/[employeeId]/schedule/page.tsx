import { addDays } from "@dmhr/business-logic";
import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { CalendarPlusIcon } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import { employeeSchedule } from "@/server/dal/attendance/schedules";
import { todayOf } from "@/server/dal/employees/access";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { assignOptions, gridColumns } from "../../../shifts/load";
import { AssignmentsTable } from "../../../shifts/assignments";
import { ScheduleGrid } from "../../../shifts/schedule-grid";
import {
  AssignDialog,
  AttendanceBranchDialog,
  DeleteOverrideButton,
  OverrideDialog,
  RemoveBranchButton,
} from "../../../shifts/shift-forms";
import { loadEmployee } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("employees.tabs"))("schedule") };
}

const WEEKS = 4;

/** One employee's schedule (MODULES H): the coming weeks, assignments, one-day changes, branches. */
export default async function EmployeeSchedulePage({
  params,
}: PageProps<"/[tenantSlug]/employees/[employeeId]/schedule">) {
  const { tenantSlug, employeeId } = await params;
  const { ctx, employee } = await loadEmployee(tenantSlug, employeeId);
  if (!employee.can.schedule) notFound();
  const today = todayOf(ctx);
  const from = addDays(today, -new Date(`${today}T00:00:00Z`).getUTCDay());
  const to = addDays(from, WEEKS * 7 - 1);
  const db = appDb();
  const schedule = await pageRead(employeeSchedule(db, ctx, employee.id, { from, to }));
  const options = schedule.canManage ? await pageRead(assignOptions(ctx)) : null;
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const columns = await gridColumns(dates, today);
  const t = await getTranslations("shifts");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const name = ar ? employee.nameAr : employee.nameEn;
  const companyId = schedule.companyId;
  const manage = options && companyId ? options : null;
  const companyShifts = manage ? manage.shifts.filter((s) => s.companyId === companyId) : [];
  const companyBranches = manage
    ? manage.branches.filter((b) => b.companyId === companyId && !schedule.branches.some((x) => x.branchId === b.id))
    : [];

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="weeks-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="weeks-h" className="text-h3 font-semibold">
            {t("employee.coming", { weeks: WEEKS })}
          </h2>
          {manage ? (
            <AssignDialog
              slug={slug}
              options={manage}
              companyId={companyId!}
              employees={{ ids: [employee.id], label: name }}
              today={today}
              trigger={
                <>
                  <CalendarPlusIcon aria-hidden />
                  {t("employee.assign")}
                </>
              }
            />
          ) : null}
        </div>
        <ScheduleGrid slug={slug} columns={columns} rows={schedule.rows} legend={schedule.legend} linkRows={false} />
      </section>

      <section aria-labelledby="assignments-h" className="flex flex-col gap-3">
        <h2 id="assignments-h" className="text-h3 font-semibold">
          {t("assignments.title")}
        </h2>
        <AssignmentsTable slug={slug} items={schedule.assignments} canManage={schedule.canManage} today={today} />
      </section>

      <section aria-labelledby="overrides-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="overrides-h" className="text-h3 font-semibold">
            {t("overrides.heading")}
          </h2>
          {manage ? <OverrideDialog slug={slug} employeeId={employee.id} shifts={companyShifts} today={today} /> : null}
        </div>
        {schedule.overrides.length === 0 ? (
          <p className="text-muted-foreground">{t("overrides.none")}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("overrides.date")}</TableHead>
                  <TableHead>{t("overrides.shift")}</TableHead>
                  <TableHead>{t("overrides.reason")}</TableHead>
                  {schedule.canManage ? (
                    <TableHead>
                      <span className="sr-only">{t("overrides.actions")}</span>
                    </TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {schedule.overrides.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell className="whitespace-nowrap">
                      <Day value={o.date} />
                    </TableCell>
                    <TableCell>{o.shiftCode ? <bdi>{o.shiftCode}</bdi> : t("overrides.rest")}</TableCell>
                    <TableCell>{o.reason}</TableCell>
                    {schedule.canManage ? (
                      <TableCell>
                        {o.date >= today ? <DeleteOverrideButton slug={slug} overrideId={o.id} /> : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section aria-labelledby="branches-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="branches-h" className="text-h3 font-semibold">
            {t("branches.heading")}
          </h2>
          {manage && companyBranches.length > 0 ? (
            <AttendanceBranchDialog slug={slug} employeeId={employee.id} branches={companyBranches} />
          ) : null}
        </div>
        <p className="text-muted-foreground">{t("branches.hint")}</p>
        {schedule.branches.length === 0 ? (
          <p className="text-muted-foreground">{t("branches.none")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {schedule.branches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-2">
                <Badge variant="neutral">
                  <bdi>{b.code}</bdi>
                </Badge>
                {ar ? b.nameAr : b.nameEn}
                {schedule.canManage ? (
                  <RemoveBranchButton slug={slug} id={b.id} label={ar ? b.nameAr : b.nameEn} />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
