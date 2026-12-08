import { expandImplied, type ModuleCode, type PermissionCode, permissionDef, REPORTING_COVERED_BY } from "./catalogue";

/** Where a role assignment applies (PERMISSIONS §1). */
export type Scope =
  | { type: "tenant" }
  | { type: "company"; companyId: string }
  | { type: "branch"; branchId: string }
  | { type: "department"; departmentId: string };

/** One role assignment of the member, with the role's permissions. */
export type Grant = {
  roleId: string;
  permissions: Iterable<PermissionCode>;
  scope: Scope;
  /** The role's sensitive permissions apply only if this assignment opted in (Auditor, Q11). */
  sensitiveOptIn: boolean;
  includeSensitive: boolean;
};

/** Effective access of one member in the active tenant. Built once per request. */
export type Access = {
  readonly isOwner: boolean;
  readonly employeeId: string | null;
  readonly enabledModules: ReadonlySet<ModuleCode>;
  readonly grants: readonly ResolvedGrant[];
};

export type ResolvedGrant = { readonly scope: Scope; readonly permissions: ReadonlySet<PermissionCode> };

/**
 * A record's position in the organization, resolved by the DAL (for employee-linked records:
 * the employee's current, or last, employment record). `departmentPath` lists the record's
 * department and all its ancestors, so a department scope also covers sub-departments.
 */
export type Target = {
  companyId?: string | null;
  branchId?: string | null;
  departmentPath?: readonly string[];
  employeeId?: string | null;
  /** For reporting-line permissions: whether the target employee reports to the member. */
  inReportingLine?: boolean;
};

export function resolveAccess(input: {
  isOwner: boolean;
  employeeId: string | null;
  enabledModules: Iterable<ModuleCode>;
  grants: readonly Grant[];
}): Access {
  const grants = input.grants.map((grant) => {
    const permissions = expandImplied(grant.permissions);
    if (grant.sensitiveOptIn && !grant.includeSensitive) {
      for (const code of [...permissions]) if (permissionDef(code).sensitive) permissions.delete(code);
    }
    return { scope: grant.scope, permissions } satisfies ResolvedGrant;
  });
  return {
    isOwner: input.isOwner,
    employeeId: input.employeeId,
    enabledModules: new Set(input.enabledModules),
    grants,
  };
}

/** Does the scope contain the target? A missing org position matches only the tenant scope. */
export function scopeContains(scope: Scope, target: Target): boolean {
  switch (scope.type) {
    case "tenant":
      return true;
    case "company":
      return target.companyId != null && target.companyId === scope.companyId;
    case "branch":
      return target.branchId != null && target.branchId === scope.branchId;
    case "department":
      return (target.departmentPath ?? []).includes(scope.departmentId);
  }
}

/** Is the permission's module enabled for the tenant (plan features plus overrides)? */
export function moduleEnabled(access: Access, code: PermissionCode): boolean {
  const { module } = permissionDef(code);
  return module === "core" || access.enabledModules.has(module);
}

/** Holds the permission somewhere (any scope)? Used for showing navigation and "create" actions. */
export function hasPermission(access: Access, code: PermissionCode): boolean {
  if (!moduleEnabled(access, code)) return false;
  return access.grants.some((g) => g.permissions.has(code));
}

/**
 * The algorithm of PERMISSIONS §2. Without a target it answers "may do this somewhere"; the
 * caller then checks the chosen company, branch or department as a target.
 */
export function can(access: Access, code: PermissionCode, target?: Target): boolean {
  if (!hasPermission(access, code)) return false;
  if (!target) return true;

  const { scope } = permissionDef(code);
  if (scope === "self") return access.employeeId != null && target.employeeId === access.employeeId;
  if (scope === "reporting") return target.inReportingLine === true;
  return access.grants.some((g) => g.permissions.has(code) && scopeContains(g.scope, target));
}

/**
 * The list filter for a permission (PERMISSIONS §2, "Lists"): the OR of the scopes of every
 * assignment that grants it. The DAL turns this into a SQL WHERE clause; rows are never
 * fetched first and filtered afterwards. Department IDs must be expanded to their
 * descendants by the DAL.
 */
export type ScopeFilter =
  | { kind: "none" }
  | { kind: "all" }
  | { kind: "some"; companyIds: string[]; branchIds: string[]; departmentIds: string[] }
  | { kind: "self"; employeeId: string }
  | { kind: "reporting" };

export function scopeFilter(access: Access, code: PermissionCode): ScopeFilter {
  if (!hasPermission(access, code)) return { kind: "none" };
  const { scope } = permissionDef(code);
  if (scope === "self") return access.employeeId ? { kind: "self", employeeId: access.employeeId } : { kind: "none" };
  if (scope === "reporting") return { kind: "reporting" };

  const companyIds = new Set<string>();
  const branchIds = new Set<string>();
  const departmentIds = new Set<string>();
  for (const g of access.grants) {
    if (!g.permissions.has(code)) continue;
    switch (g.scope.type) {
      case "tenant":
        return { kind: "all" };
      case "company":
        companyIds.add(g.scope.companyId);
        break;
      case "branch":
        branchIds.add(g.scope.branchId);
        break;
      case "department":
        departmentIds.add(g.scope.departmentId);
        break;
    }
  }
  return { kind: "some", companyIds: [...companyIds], branchIds: [...branchIds], departmentIds: [...departmentIds] };
}

/**
 * No privilege escalation (PERMISSIONS §7.1): a member may grant only permissions they hold,
 * at a scope no wider than their own. Account owners are exempt. `scopeTarget` is the org
 * position of the scope being granted (resolved by the DAL; for a tenant scope pass
 * `{ tenantWide: true }`). Returns the codes the grantor may not grant.
 */
export function ungrantable(
  grantor: Access,
  codes: Iterable<PermissionCode>,
  scopeTarget: Target & { tenantWide?: boolean },
): PermissionCode[] {
  if (grantor.isOwner) return [];
  const missing: PermissionCode[] = [];
  for (const code of expandImplied(codes)) {
    const { scope } = permissionDef(code);
    // "self" permissions reach only the grantee's own record, so they never widen anyone's
    // access. "Reporting" permissions are covered by the same code or by tenant-wide holders of
    // the matching tenant permissions (PERMISSIONS §7.1).
    const held =
      scope === "self"
        ? true
        : scope === "reporting"
          ? grantor.grants.some((g) => g.permissions.has(code)) || coveredAtTenant(grantor, code)
          : grantor.grants.some(
              (g) =>
                g.permissions.has(code) &&
                (g.scope.type === "tenant" || (!scopeTarget.tenantWide && scopeContains(g.scope, scopeTarget))),
            );
    if (!held) missing.push(code);
  }
  return missing;
}

function coveredAtTenant(grantor: Access, code: PermissionCode): boolean {
  const covering = (REPORTING_COVERED_BY as Partial<Record<PermissionCode, readonly PermissionCode[]>>)[code];
  if (!covering) return false;
  return covering.every((c) => grantor.grants.some((g) => g.scope.type === "tenant" && g.permissions.has(c)));
}
