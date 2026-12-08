import type { LimitCode } from "@dmhr/business-logic";
import type { Tx } from "@dmhr/database";
import { ROLE_TEMPLATES } from "@dmhr/permissions";

export type Usage = Record<LimitCode, number> & { storageBytes: number };

/**
 * Self-service (D39): the `self.*` permissions plus whatever else the Employee template gives
 * every employee (viewing the org chart). Holding only these doesn't make a member an admin.
 */
export const SELF_SERVICE_EXTRA: readonly string[] = ROLE_TEMPLATES.employee.permissions.filter(
  (c) => !c.startsWith("self."),
);

const isSelfService = (code: string) => code.startsWith("self.") || SELF_SERVICE_EXTRA.includes(code);

/**
 * Admin users (D39): active members, other than support-access memberships, holding at least
 * one permission beyond self-service through an active role, or the owner role.
 */
export async function countAdminUsers(tx: Tx, tenantId: string): Promise<number> {
  return tx.tenantMembership.count({
    where: {
      tenantId,
      status: "active",
      isSupportGrant: false,
      roles: {
        some: {
          role: {
            active: true,
            OR: [
              { isOwnerRole: true },
              {
                permissions: {
                  some: { permissionCode: { not: { startsWith: "self." }, notIn: [...SELF_SERVICE_EXTRA] } },
                },
              },
            ],
          },
        },
      },
    },
  });
}

/** Does this role count towards the admin-users limit (D39)? */
export async function isAdminRole(tx: Tx, roleId: string): Promise<boolean> {
  const role = await tx.role.findUnique({
    where: { id: roleId },
    select: { isOwnerRole: true, permissions: { select: { permissionCode: true } } },
  });
  return !!role && (role.isOwnerRole || role.permissions.some((p) => !isSelfService(p.permissionCode)));
}

/**
 * Current usage for limits and the daily snapshot (PRD §4). Employees, companies, branches
 * and stored files have no tables yet: their modules (Phases 7–9) add the counts here, and
 * until then a tenant has none of them. The billable quantity is active employees (D38).
 */
export async function measureUsage(tx: Tx, tenantId: string): Promise<Usage> {
  const adminUsers = await countAdminUsers(tx, tenantId);
  return {
    active_employees: 0,
    companies: 0,
    branches: 0,
    admin_users: adminUsers,
    storage_gb: 0,
    storageBytes: 0,
  };
}

/** The billable quantity (D38): active employees on the billing date. */
export type QuantityMeter = (tx: Tx, tenantId: string) => Promise<number>;
export const activeEmployees: QuantityMeter = async (tx, tenantId) =>
  (await measureUsage(tx, tenantId)).active_employees;
