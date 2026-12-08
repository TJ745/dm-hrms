import { type Grant } from "./authorize";
import { MODULES, PERMISSION_CODES, permissionDef, type ModuleCode, type PermissionCode } from "./catalogue";

/**
 * Feature flags (PRD §4): every plan module except `core`, which is never switched off.
 * Seeded into the `feature` table.
 */
export const FEATURE_CODES = MODULES.filter((m) => m !== "core") as Exclude<ModuleCode, "core">[];
export type FeatureCode = (typeof FEATURE_CODES)[number];

export function isFeatureCode(value: string): value is FeatureCode {
  return (FEATURE_CODES as readonly string[]).includes(value);
}

/** Platform permissions (PERMISSIONS §4.7): platform staff only, never held by tenant roles. */
export const PLATFORM_PERMISSIONS = [
  "platform.tenant.view",
  "platform.tenant.manage",
  "platform.tenant.suspend",
  "platform.plan.manage",
  "platform.billing.view",
  "platform.billing.manage",
  "platform.settings.manage",
  "platform.audit.view",
  "platform.support.request",
] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];

export const PLATFORM_ROLES = ["super_admin", "support", "billing"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformRole, readonly PlatformPermission[]> = {
  super_admin: PLATFORM_PERMISSIONS,
  support: ["platform.tenant.view", "platform.support.request"],
  billing: ["platform.tenant.view", "platform.billing.view", "platform.billing.manage", "platform.plan.manage"],
};

export function isPlatformRole(value: string): value is PlatformRole {
  return (PLATFORM_ROLES as readonly string[]).includes(value);
}

export function platformCan(role: PlatformRole, permission: PlatformPermission): boolean {
  return PLATFORM_ROLE_PERMISSIONS[role].includes(permission);
}

/**
 * Support access (MODULES A, PERMISSIONS §6): a temporary read-only role. It holds every
 * tenant-scoped view permission; the sensitive ones only when the account owner ticked
 * "include sensitive data". Self-service and team permissions need an employee record or a
 * reporting line, so they are left out.
 */
export const SUPPORT_VIEW_PERMISSIONS: readonly PermissionCode[] = PERMISSION_CODES.filter(
  (code) => code.endsWith(".view") && (permissionDef(code).scope ?? "assigned") === "assigned",
);

export function supportGrant(includeSensitive: boolean): Grant {
  return {
    roleId: "support",
    permissions: SUPPORT_VIEW_PERMISSIONS,
    scope: { type: "tenant" },
    sensitiveOptIn: true,
    includeSensitive,
  };
}
