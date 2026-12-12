import type { Tx } from "@dmhr/database";
import {
  type Access,
  type Grant,
  MODULES,
  type ModuleCode,
  PERMISSION_CODES,
  type Scope,
  isPermissionCode,
  resolveAccess,
} from "@dmhr/permissions";

/**
 * A member's effective access from their role assignments (PERMISSIONS §1–2), for any caller
 * holding a transaction that can read the member's roles: the web's request (RLS) and the
 * worker building an export as the member (Phase 16). The owner role holds every permission
 * in code: it has no role_permission rows and can't be edited. Modules outside the plan are
 * off for everyone, owners included (PRD §4).
 */
export async function loadAccess(
  tx: Tx,
  membershipId: string,
  employeeId: string | null,
  enabledModules: Iterable<ModuleCode> = MODULES,
): Promise<Access> {
  const assignments = await tx.membershipRole.findMany({
    where: { membershipId, role: { active: true } },
    select: {
      roleId: true,
      scopeType: true,
      companyId: true,
      branchId: true,
      departmentId: true,
      includeSensitive: true,
      role: {
        select: { isOwnerRole: true, sensitiveOptIn: true, permissions: { select: { permissionCode: true } } },
      },
    },
  });

  const grants: Grant[] = assignments.map((a) => ({
    roleId: a.roleId,
    permissions: a.role.isOwnerRole
      ? PERMISSION_CODES
      : a.role.permissions.map((p) => p.permissionCode).filter(isPermissionCode),
    scope: toScope(a),
    sensitiveOptIn: a.role.sensitiveOptIn,
    includeSensitive: a.includeSensitive,
  }));

  return resolveAccess({
    isOwner: assignments.some((a) => a.role.isOwnerRole),
    employeeId,
    enabledModules,
    grants,
  });
}

export function toScope(a: {
  scopeType: "tenant" | "company" | "branch" | "department";
  companyId: string | null;
  branchId: string | null;
  departmentId: string | null;
}): Scope {
  switch (a.scopeType) {
    case "company":
      return { type: "company", companyId: a.companyId as string };
    case "branch":
      return { type: "branch", branchId: a.branchId as string };
    case "department":
      return { type: "department", departmentId: a.departmentId as string };
    default:
      return { type: "tenant" };
  }
}
