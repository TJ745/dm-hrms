import type { DbClient } from "@dmhr/database";
import { loadEntitlements } from "@dmhr/billing";
import {
  type Access,
  type Grant,
  type ModuleCode,
  PERMISSION_CODES,
  type Scope,
  type Target,
  isPermissionCode,
  resolveAccess,
} from "@dmhr/permissions";

/**
 * Who in a tenant may hear about an employee or a document (worker side of PERMISSIONS §2).
 * The worker runs as the platform role, so every query names the tenant explicitly. Access is
 * resolved exactly as the app does it: the same catalogue, implications and scopes.
 */
export type Member = {
  membershipId: string;
  userId: string;
  employeeId: string | null;
  email: string;
  locale: "ar" | "en";
  access: Access;
  /** Active roles held (announcement audiences, Phase 13). */
  roleIds: string[];
};

export type Audience = {
  tenantId: string;
  slug: string;
  modules: ReadonlySet<ModuleCode>;
  members: Member[];
};

const isLocale = (v: string | null | undefined): v is "ar" | "en" => v === "ar" || v === "en";

function toScope(a: {
  scopeType: string;
  companyId: string | null;
  branchId: string | null;
  departmentId: string | null;
}): Scope {
  if (a.scopeType === "company") return { type: "company", companyId: a.companyId! };
  if (a.scopeType === "branch") return { type: "branch", branchId: a.branchId! };
  if (a.scopeType === "department") return { type: "department", departmentId: a.departmentId! };
  return { type: "tenant" };
}

/** Tenants that are running (not pending, suspended, cancelled or purged). */
export async function runningTenants(db: DbClient) {
  return db.tenant.findMany({
    where: { status: { in: ["trialing", "active", "past_due"] } },
    select: { id: true, slug: true, defaultLocale: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function loadAudience(db: DbClient, tenant: { id: string; slug: string; defaultLocale: string }) {
  const entitlements = await loadEntitlements(db, tenant.id);
  const modules = new Set<ModuleCode>(["core", ...(entitlements ? [...entitlements.features] : [])] as ModuleCode[]);
  const rows = await db.tenantMembership.findMany({
    where: { tenantId: tenant.id, status: "active", isSupportGrant: false },
    select: {
      id: true,
      userId: true,
      employeeId: true,
      user: { select: { email: true, locale: true } },
      roles: {
        where: { role: { active: true } },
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
      },
    },
  });
  const fallback = isLocale(tenant.defaultLocale) ? tenant.defaultLocale : "ar";
  const members: Member[] = rows.map((m) => {
    const grants: Grant[] = m.roles.map((a) => ({
      roleId: a.roleId,
      permissions: a.role.isOwnerRole
        ? PERMISSION_CODES
        : a.role.permissions.map((p) => p.permissionCode).filter(isPermissionCode),
      scope: toScope(a),
      sensitiveOptIn: a.role.sensitiveOptIn,
      includeSensitive: a.includeSensitive,
    }));
    return {
      membershipId: m.id,
      userId: m.userId,
      employeeId: m.employeeId,
      email: m.user.email,
      locale: isLocale(m.user.locale) ? m.user.locale : fallback,
      roleIds: [...new Set(m.roles.map((r) => r.roleId))],
      access: resolveAccess({
        isOwner: m.roles.some((r) => r.role.isOwnerRole),
        employeeId: m.employeeId,
        enabledModules: modules,
        grants,
      }),
    };
  });
  return { tenantId: tenant.id, slug: tenant.slug, modules, members } satisfies Audience;
}

/** An employee's position today (as the app computes it) and its department path. */
export async function employeeTargets(
  db: DbClient,
  tenantId: string,
  employeeIds: string[],
  today: string,
): Promise<Map<string, Target & { managerEmployeeId: string | null }>> {
  if (employeeIds.length === 0) return new Map();
  const rows = await db.$queryRaw<
    { employeeId: string; companyId: string; branchId: string; departmentId: string; managerId: string | null }[]
  >`
    SELECT DISTINCT ON (r.employee_id)
           r.employee_id::text AS "employeeId", r.company_id::text AS "companyId", r.branch_id::text AS "branchId",
           r.department_id::text AS "departmentId", r.manager_employee_id::text AS "managerId"
      FROM employment_record r
     WHERE r.tenant_id = ${tenantId}::uuid AND r.employee_id = ANY(${employeeIds}::uuid[])
     ORDER BY r.employee_id, (r.effective_from <= ${today}::date) DESC,
              CASE WHEN r.effective_from <= ${today}::date THEN r.effective_from END DESC, r.effective_from ASC`;
  const departments = await db.department.findMany({ where: { tenantId }, select: { id: true, parentId: true } });
  const parent = new Map(departments.map((d) => [d.id, d.parentId]));
  const pathOf = (id: string) => {
    const path: string[] = [];
    for (let at: string | null | undefined = id; at && path.length < 200; at = parent.get(at)) path.push(at);
    return path;
  };
  return new Map(
    rows.map((r) => [
      r.employeeId,
      {
        companyId: r.companyId,
        branchId: r.branchId,
        departmentPath: pathOf(r.departmentId),
        employeeId: r.employeeId,
        managerEmployeeId: r.managerId,
      },
    ]),
  );
}
