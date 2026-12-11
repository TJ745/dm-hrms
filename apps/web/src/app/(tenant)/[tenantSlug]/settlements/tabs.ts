import "server-only";
import { type TenantContext, usable } from "@/server/context";

/** The settlement pages the member may open (plan module and permission). */
export function settlementTabs(ctx: TenantContext) {
  const view = usable(ctx, "settlement.view");
  return {
    list: view,
    liability: view,
    rules: view || usable(ctx, "eos.ruleset.manage"),
  };
}
