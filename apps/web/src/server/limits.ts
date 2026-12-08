import "server-only";
import { canAdd, type Limits, limitState } from "@dmhr/business-logic";
import { countAdminUsers, isAdminRole } from "@dmhr/billing";
import type { Tx } from "@dmhr/database";
import { DomainError } from "./result";

/**
 * Admin users limit (PRD §4, D39): adding a member with a role beyond self-service is refused
 * at the limit, with an upgrade prompt. Existing members are never affected. Call inside the
 * transaction that makes the change, before it.
 */
export async function assertAdminCapacity(
  tx: Tx,
  tenantId: string,
  limits: Limits | null | undefined,
  change: { roleIds: string[]; membershipId?: string },
): Promise<void> {
  const limit = limits?.admin_users ?? null;
  if (limit === null) return;
  let grantsAdmin = false;
  for (const roleId of change.roleIds) {
    if (await isAdminRole(tx, roleId)) {
      grantsAdmin = true;
      break;
    }
  }
  if (!grantsAdmin) return;
  if (change.membershipId && (await isAdminMember(tx, change.membershipId))) return;
  // Serialise concurrent additions in this tenant so two can't both take the last place.
  await tx.$queryRaw`SELECT id FROM tenant WHERE id = ${tenantId}::uuid FOR UPDATE`;
  const used = await countAdminUsers(tx, tenantId);
  if (!canAdd(used, limit)) throw new DomainError("LIMIT_REACHED", "errors.limits.adminUsers", { limit });
}

/** Reactivating a member who holds an admin role counts as adding one. */
export async function assertCanReactivate(
  tx: Tx,
  tenantId: string,
  limits: Limits | null | undefined,
  membershipId: string,
): Promise<void> {
  const limit = limits?.admin_users ?? null;
  if (limit === null) return;
  const roles = await tx.membershipRole.findMany({ where: { membershipId }, select: { roleId: true } });
  await assertAdminCapacity(tx, tenantId, limits, { roleIds: roles.map((r) => r.roleId) });
}

async function isAdminMember(tx: Tx, membershipId: string): Promise<boolean> {
  const m = await tx.tenantMembership.findUnique({
    where: { id: membershipId },
    select: { status: true, roles: { select: { roleId: true } } },
  });
  if (!m || m.status !== "active") return false;
  for (const r of m.roles) if (await isAdminRole(tx, r.roleId)) return true;
  return false;
}

export { limitState };
