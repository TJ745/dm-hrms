import "server-only";
import { type TenantContext, usable } from "@/server/context";

/** The leave pages the member may open (plan module and permission). */
export function leaveTabs(ctx: TenantContext) {
  const requests = usable(ctx, "leave.view") || usable(ctx, "team.leave.view");
  const calendar = usable(ctx, "leave.calendar.view") || usable(ctx, "team.leave.view");
  const setup = usable(ctx, "leave.view") || usable(ctx, "leave.type.manage") || usable(ctx, "leave.policy.manage");
  const opening = usable(ctx, "leave.balance.adjust");
  return { requests, calendar, types: setup, policies: setup, opening };
}
