import type { PermissionCode } from "@dmhr/permissions";
import { type TenantContext, allows } from "@/server/context";

/** The company pages and the permission each needs (D48: view permissions open them read-only; editing needs the manage permission). */
export const COMPANY_TABS = [
  { key: "profile", path: "", codes: ["company.view"] },
  { key: "settings", path: "/settings", codes: ["company.view"] },
  { key: "branches", path: "/branches", codes: ["branch.view", "kiosk.manage"] },
  { key: "departments", path: "/departments", codes: ["org.structure.view"] },
  { key: "jobs", path: "/jobs", codes: ["org.structure.view"] },
  { key: "calendars", path: "/calendars", codes: ["org.calendar.view"] },
] as const satisfies readonly { key: string; path: string; codes: readonly PermissionCode[] }[];

export type CompanyTab = (typeof COMPANY_TABS)[number];

/** The tabs this member may open (scope is checked again by each page's DAL read). */
export function companyTabs(ctx: TenantContext): CompanyTab[] {
  return COMPANY_TABS.filter((tab) => tab.codes.some((c) => allows(ctx, c)));
}
