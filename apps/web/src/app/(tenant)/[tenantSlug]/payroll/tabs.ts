import "server-only";
import { type TenantContext, usable } from "@/server/context";

/** The payroll pages the member may open (plan module and permission). */
export function payrollTabs(ctx: TenantContext) {
  const view = usable(ctx, "payroll.view");
  const setup = view || usable(ctx, "payroll.setup.manage");
  return {
    runs: view,
    inputs: view,
    adjustments: view,
    components: setup,
    structures: setup,
    socialInsurance: setup,
  };
}
