import "server-only";
import { cache } from "react";
import { allows } from "@/server/context";
import { getMyEmployee } from "@/server/dal/employees/employees";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";

/** The member's own employee record (D46), once per request; null when the account isn't linked. */
export const loadMe = cache(async (tenantSlug: string) => {
  const ctx = await getTenantContext(tenantSlug);
  const employee =
    ctx.employeeId && allows(ctx, "self.profile.view") ? await pageRead(getMyEmployee(appDb(), ctx)) : null;
  return { ctx, employee };
});
