import type { LimitCode } from "@dmhr/business-logic";
import type { Prisma, Tx } from "@dmhr/database";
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
 * Current usage for limits and the daily snapshot (PRD §4). Companies count while active,
 * branches while they and their company are active. Stored files count once confirmed: an
 * upload still pending doesn't count, and is cleaned up after 24 hours. Active employees are
 * those working or about to finish (probation, active, on notice): the billable quantity (D38).
 * Pre-boarding hires count from their start, exited ones no longer.
 */
/** Employees that count as active for billing and the employees limit (D38). */
export const BILLABLE_EMPLOYEE = {
  status: { in: ["probation", "active", "on_notice"] },
  deletedAt: null,
} satisfies Prisma.EmployeeWhereInput;

export async function measureUsage(tx: Tx, tenantId: string): Promise<Usage> {
  // One query at a time: a transaction runs on a single connection.
  const adminUsers = await countAdminUsers(tx, tenantId);
  const companies = await tx.company.count({ where: { tenantId, active: true } });
  const branches = await tx.branch.count({ where: { tenantId, active: true, company: { active: true } } });
  const storageBytes = await storedBytes(tx, tenantId);
  const employees = await tx.employee.count({ where: { tenantId, ...BILLABLE_EMPLOYEE } });
  return {
    active_employees: employees,
    companies,
    branches,
    admin_users: adminUsers,
    storage_gb: bytesToGb(storageBytes),
    storageBytes,
  };
}

/** Bytes of confirmed files (PRD §4 storage limit). `includePending` also counts uploads in flight. */
export async function storedBytes(tx: Tx, tenantId: string, includePending = false): Promise<number> {
  const sum = await tx.fileObject.aggregate({
    where: { tenantId, state: includePending ? { in: ["active", "pending"] } : "active" },
    _sum: { sizeBytes: true },
  });
  return sum._sum.sizeBytes ?? 0;
}

/** Storage limits are in decimal gigabytes; usage shows two decimals. */
export const BYTES_PER_GB = 1_000_000_000;
export const bytesToGb = (bytes: number) => Math.round((bytes / BYTES_PER_GB) * 100) / 100;

/** The billable quantity (D38): active employees on the billing date. */
export type QuantityMeter = (tx: Tx, tenantId: string) => Promise<number>;
export const activeEmployees: QuantityMeter = async (tx, tenantId) =>
  (await measureUsage(tx, tenantId)).active_employees;
