import "server-only";
import { type TenantContext, usable } from "@/server/context";
import { attendanceOptions } from "@/server/dal/attendance/options";
import { listRotations, listShifts } from "@/server/dal/attendance/shifts";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import type { GridColumn } from "./schedule-grid";
import type { AssignOptions } from "./shift-forms";

/** The shifts pages the member may open (plan module and permission). */
export function shiftTabs(ctx: TenantContext) {
  const definitions = usable(ctx, "schedule.view");
  const grid = definitions || usable(ctx, "team.schedule.view");
  return { grid, definitions };
}

/** What the assign dialog offers; null when the member can't assign schedules. */
export async function assignOptions(ctx: TenantContext): Promise<AssignOptions | null> {
  const db = appDb();
  if (!usable(ctx, "schedule.assign") || !usable(ctx, "schedule.view")) return null;
  const [places, shifts, rotations] = await Promise.all([
    attendanceOptions(db, ctx, ["schedule.assign"]),
    listShifts(db, ctx),
    listRotations(db, ctx),
  ]);
  const pick = (x: {
    id: string;
    companyId: string;
    code: string;
    nameAr: string;
    nameEn: string;
    active: boolean;
  }) => ({
    id: x.id,
    companyId: x.companyId,
    code: x.code,
    nameAr: x.nameAr,
    nameEn: x.nameEn,
    active: x.active,
  });
  return { ...places, shifts: shifts.map(pick), rotations: rotations.map(pick) };
}

/** Column heads for the dates of a grid ("Sun 14"). */
export async function gridColumns(dates: readonly string[], today: string): Promise<GridColumn[]> {
  const f = await getFormatter();
  return dates.map((date) => ({ date, label: f.weekday(new Date(`${date}T12:00:00Z`)), today: date === today }));
}
