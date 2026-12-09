import type { PermissionCode } from "@dmhr/permissions";
import { type TenantContext, allows } from "@/server/context";

/** The company pages and the permission each needs (PERMISSIONS §4: admin pages need manage permissions). */
export const COMPANY_TABS = [
  { key: "profile", path: "", codes: ["company.profile.manage"] },
  { key: "settings", path: "/settings", codes: ["company.settings.manage"] },
  { key: "branches", path: "/branches", codes: ["branch.manage", "kiosk.manage"] },
  { key: "departments", path: "/departments", codes: ["org.structure.manage"] },
  { key: "jobs", path: "/jobs", codes: ["org.structure.manage"] },
  { key: "calendars", path: "/calendars", codes: ["org.calendar.manage"] },
] as const satisfies readonly { key: string; path: string; codes: readonly PermissionCode[] }[];

export type CompanyTab = (typeof COMPANY_TABS)[number];

/** The tabs this member may open (scope is checked again by each page's DAL read). */
export function companyTabs(ctx: TenantContext): CompanyTab[] {
  return COMPANY_TABS.filter((tab) => tab.codes.some((c) => allows(ctx, c)));
}
