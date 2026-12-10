import { monthQuery } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { usable } from "@/server/context";
import { employeeDays } from "@/server/dal/attendance/days";
import { employeeOvertime } from "@/server/dal/attendance/overtime";
import { todayOf } from "@/server/dal/employees/access";
import { appDb } from "@/server/db";
import { DomainError } from "@/server/result";
import { pageRead } from "@/server/tenant-context";
import { ManualPunchDialog, OvertimeRequestDialog, RecalculateDialog } from "../../../attendance/attendance-forms";
import { DaysTable } from "../../../attendance/days-table";
import { OvertimeTable } from "../../../attendance/overtime/table";
import { MonthNav, monthRange } from "../../../attendance/parts";
import { loadEmployee } from "../load";

/** Overtime outside the member's overtime reach (it can differ from attendance's): the section is left out. */
function outOfReach(error: unknown): null {
  if (error instanceof DomainError && (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")) return null;
  throw error;
}

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("employees.tabs"))("attendance") };
}

/** One employee's days and punches for a month, and their overtime (MODULES G). */
export default async function EmployeeAttendancePage({
  params,
  searchParams,
}: PageProps<"/[tenantSlug]/employees/[employeeId]/attendance">) {
  const { tenantSlug, employeeId } = await params;
  const { ctx, employee } = await loadEmployee(tenantSlug, employeeId);
  if (!employee.can.attendance) notFound();
  const query = monthQuery.parse(await searchParams);
  const today = todayOf(ctx);
  const range = monthRange(query.month, today);
  const to = range.to < today ? range.to : today;
  const db = appDb();
  const overtimeReadable = usable(ctx, "overtime.view") || usable(ctx, "team.attendance.view");
  const [days, overtime] = await pageRead(
    Promise.all([
      employeeDays(db, ctx, employee.id, { from: range.from, to }),
      overtimeReadable
        ? employeeOvertime(db, ctx, employee.id, { from: range.from, to: range.to }).catch(outOfReach)
        : Promise.resolve(null),
    ]),
  );
  const t = await getTranslations("attendance");
  const slug = ctx.tenantSlug;
  const base = `/${slug}/employees/${employee.id}/attendance`;
  const canOvertime = usable(ctx, "overtime.manage");
  const timeOff = ctx.access.enabledModules.has("leave");
  return (
    <div className="flex flex-col gap-6">
      <MonthNav
        range={range}
        href={(month) => `${base}?month=${month}`}
        actions={
          <>
            {days.canManage ? (
              <ManualPunchDialog slug={slug} employeeId={employee.id} defaultDate={to} max={today} />
            ) : null}
            {days.canRecalculate ? (
              <RecalculateDialog slug={slug} employeeId={employee.id} from={range.from} to={to} />
            ) : null}
          </>
        }
      />
      {days.days.length === 0 ? (
        <EmptyState title={t("days.empty")} body={t("days.emptyBody")} />
      ) : (
        <DaysTable days={days.days} voidSlug={days.canManage ? slug : undefined} />
      )}

      {overtime ? (
        <section aria-labelledby="ot-h" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="ot-h" className="text-h3 font-semibold">
              {t("overtime.title")}
            </h2>
            {canOvertime ? (
              <OvertimeRequestDialog slug={slug} employeeId={employee.id} min={today} timeOff={timeOff} />
            ) : null}
          </div>
          {overtime.length === 0 ? (
            <p className="text-muted-foreground">{t("overtime.noneThisMonth")}</p>
          ) : (
            <OvertimeTable
              slug={slug}
              items={overtime}
              showEmployee={false}
              canSubmit={canOvertime}
              timeOff={timeOff}
            />
          )}
        </section>
      ) : null}
    </div>
  );
}
