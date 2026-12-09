import "server-only";
import { type TenantContext, usable } from "@/server/context";

/** The attendance pages the member may open (plan module and permission). */
export function attendanceTabs(ctx: TenantContext) {
  const board = usable(ctx, "attendance.view") || usable(ctx, "team.attendance.view");
  const reviews = usable(ctx, "attendance.manual.create");
  const overtime = usable(ctx, "overtime.view") || usable(ctx, "team.attendance.view");
  return { board, reviews, overtime };
}
