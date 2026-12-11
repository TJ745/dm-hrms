import "server-only";
import { type TenantContext, usable } from "@/server/context";

/** The loan pages the member may open (plan module and permission). */
export function loanTabs(ctx: TenantContext) {
  return {
    list: usable(ctx, "loan.view") || usable(ctx, "loan.manage"),
    types: usable(ctx, "loan.type.manage"),
  };
}
