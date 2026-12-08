import "server-only";
import type { DbClient } from "@dmhr/database";
import { platformDb } from "./db";

/**
 * Cross-tenant questions that must be answered before any tenant context exists
 * (ARCHITECTURE §6.2). Each returns the minimum needed and nothing personal.
 */

/** Is the slug free? Slugs are unique across all tenants, which RLS would hide. */
export async function slugTaken(slug: string, db: DbClient = platformDb()): Promise<boolean> {
  const found = await db.tenant.findUnique({ where: { slug }, select: { id: true } });
  return found !== null;
}

/**
 * Which tenant does an invitation token belong to? Called with the token's SHA-256 only.
 * Returns the tenant so the accept flow can continue inside that tenant's RLS context.
 */
export async function invitationTenant(
  tokenHash: string,
  db: DbClient = platformDb(),
): Promise<{ invitationId: string; tenantId: string } | null> {
  const found = await db.invitation.findUnique({
    where: { tokenHash },
    select: { id: true, tenantId: true },
  });
  return found ? { invitationId: found.id, tenantId: found.tenantId } : null;
}
