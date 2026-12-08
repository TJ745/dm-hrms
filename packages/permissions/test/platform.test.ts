import { describe, expect, it } from "vitest";
import {
  can,
  FEATURE_CODES,
  hasPermission,
  MODULES,
  moduleEnabled,
  PERMISSION_CODES,
  permissionDef,
  PLATFORM_PERMISSIONS,
  PLATFORM_ROLE_PERMISSIONS,
  platformCan,
  resolveAccess,
  SUPPORT_VIEW_PERMISSIONS,
  supportGrant,
} from "../src";

describe("platform permissions", () => {
  it("matches the PERMISSIONS §4.7 role table", () => {
    expect(PLATFORM_ROLE_PERMISSIONS.super_admin).toEqual(PLATFORM_PERMISSIONS);
    expect(platformCan("support", "platform.support.request")).toBe(true);
    expect(platformCan("support", "platform.tenant.suspend")).toBe(false);
    expect(platformCan("billing", "platform.billing.manage")).toBe(true);
    expect(platformCan("billing", "platform.settings.manage")).toBe(false);
  });

  it("never overlaps tenant permissions", () => {
    for (const code of PLATFORM_PERMISSIONS) expect(PERMISSION_CODES).not.toContain(code);
  });

  it("makes every module except core a feature", () => {
    expect(FEATURE_CODES).toEqual(MODULES.filter((m) => m !== "core"));
  });
});

describe("feature gating", () => {
  it("disables a module's permissions even for the owner", () => {
    const access = resolveAccess({
      isOwner: true,
      employeeId: null,
      enabledModules: ["core", "employees"],
      grants: [
        {
          roleId: "r",
          permissions: ["payroll.view", "employee.view", "tenant.billing.manage"],
          scope: { type: "tenant" },
          sensitiveOptIn: false,
          includeSensitive: false,
        },
      ],
    });
    expect(moduleEnabled(access, "payroll.view")).toBe(false);
    expect(can(access, "payroll.view")).toBe(false);
    expect(can(access, "employee.view")).toBe(true);
    // core is always on, even when not listed
    expect(moduleEnabled(resolveAccess({ ...access, enabledModules: [], grants: [] }), "tenant.billing.manage")).toBe(
      true,
    );
  });
});

describe("support access grant", () => {
  const all = MODULES;

  it("is read-only", () => {
    for (const code of SUPPORT_VIEW_PERMISSIONS) expect(code.endsWith(".view")).toBe(true);
    const access = resolveAccess({
      isOwner: false,
      employeeId: null,
      enabledModules: all,
      grants: [supportGrant(true)],
    });
    expect(hasPermission(access, "employee.view")).toBe(true);
    expect(hasPermission(access, "employee.update")).toBe(false);
    expect(hasPermission(access, "user.invite")).toBe(false);
    expect(hasPermission(access, "self.profile.view")).toBe(false);
  });

  it("excludes sensitive groups unless the owner included them", () => {
    const without = resolveAccess({
      isOwner: false,
      employeeId: null,
      enabledModules: all,
      grants: [supportGrant(false)],
    });
    const sensitive = SUPPORT_VIEW_PERMISSIONS.filter((c) => permissionDef(c).sensitive);
    expect(sensitive).toContain("employee.salary.view");
    for (const code of sensitive) expect(hasPermission(without, code)).toBe(false);
    const withSensitive = resolveAccess({
      isOwner: false,
      employeeId: null,
      enabledModules: all,
      grants: [supportGrant(true)],
    });
    for (const code of sensitive) expect(hasPermission(withSensitive, code)).toBe(true);
  });
});
