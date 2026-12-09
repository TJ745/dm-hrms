import "server-only";
import { type DbClient, Prisma, type Tx, uuidv7, withTenant, withUser } from "@dmhr/database";
import { DEFAULT_REMINDER_OFFSETS, DOCUMENT_CATEGORY_PRESETS } from "@dmhr/business-logic";
import { trialPlanVersionId } from "@dmhr/billing";
import { ROLE_TEMPLATES, ROLE_TEMPLATE_CODES, type RoleTemplateCode } from "@dmhr/permissions";
import { type AuditActor, audit } from "../audit";
import { slugTaken } from "../platform/lookups";
import { DomainError } from "../result";
import { createOwnerInvitation } from "./members";

/** PRD §3.3, D11: a new workspace has full features for 14 days. */
export const TRIAL_DAYS = 14;

const SLUG_TAKEN = new DomainError("VALIDATION", "errors.validation.summary", undefined, {
  workspaceSlug: ["errors.validation.slugTaken"],
});
/** The console's create-tenant form names the field `slug`. */
const SLUG_TAKEN_PLATFORM = new DomainError("VALIDATION", "errors.validation.summary", undefined, {
  slug: ["errors.validation.slugTaken"],
});

/**
 * Creates a workspace (tenant) with its default roles and makes the user its account owner
 * (D33). From signup the tenant starts as `pending_verification` and its trial begins when the
 * address is verified; a verified user creating another workspace starts trialing at once.
 */
export async function createWorkspace(
  db: DbClient,
  input: {
    userId: string;
    name: string;
    slug: string;
    verified: boolean;
    meta: { ip: string | null; userAgent: string | null; requestId: string | null };
    now?: Date;
  },
): Promise<{ tenantId: string; slug: string }> {
  if (await slugTaken(input.slug)) throw SLUG_TAKEN;
  const now = input.now ?? new Date();
  const tenantId = uuidv7(now.getTime());
  const membershipId = uuidv7(now.getTime());

  try {
    await withTenant(db, { tenantId, userId: input.userId }, async (tx) => {
      await tx.tenant.create({
        data: {
          id: tenantId,
          slug: input.slug,
          name: input.name,
          status: input.verified ? "trialing" : "pending_verification",
          trialEndsAt: input.verified ? addDays(now, TRIAL_DAYS) : null,
        },
      });
      // The trial subscription (D33, Phase 6): the trial plan, every feature, 14 days.
      await tx.subscription.create({ data: { tenantId, planVersionId: await trialPlanVersionId(tx) } });
      await tx.tenantMembership.create({
        data: { id: membershipId, tenantId, userId: input.userId, status: "active", createdBy: input.userId },
      });
      const roles = await seedDefaultRoles(tx, tenantId, input.userId);
      await seedDocumentCategories(tx, tenantId);
      await tx.membershipRole.create({
        data: {
          tenantId,
          membershipId,
          roleId: roles.account_owner,
          scopeType: "tenant",
          createdBy: input.userId,
        },
      });
      const actor: AuditActor = { tenantId, userId: input.userId, membershipId, ...input.meta };
      await audit(tx, actor, {
        action: "tenant.create",
        entityType: "tenant",
        entityId: tenantId,
        changes: { slug: [null, input.slug], name: [null, input.name] },
      });
    });
  } catch (error) {
    // Two signups racing for the same slug: the unique index decides.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw SLUG_TAKEN;
    throw error;
  }
  return { tenantId, slug: input.slug };
}

/**
 * A tenant created by a super admin (MODULES A): trialing at once, with its default roles and
 * no members. The owner joins through the emailed invitation. The caller (dal/platform) has
 * checked platform.tenant.manage and writes the platform audit entry.
 */
export async function createTenantByPlatform(
  db: DbClient,
  input: {
    actorUserId: string;
    name: string;
    slug: string;
    ownerEmail: string;
    appUrl: string;
    meta: { ip: string | null; userAgent: string | null; requestId: string | null };
    now?: Date;
  },
): Promise<{ tenantId: string; slug: string }> {
  if (await slugTaken(input.slug)) throw SLUG_TAKEN_PLATFORM;
  const now = input.now ?? new Date();
  const tenantId = uuidv7(now.getTime());
  try {
    await withTenant(db, { tenantId, userId: input.actorUserId }, async (tx) => {
      await tx.tenant.create({
        data: {
          id: tenantId,
          slug: input.slug,
          name: input.name,
          status: "trialing",
          trialEndsAt: addDays(now, TRIAL_DAYS),
        },
      });
      await tx.subscription.create({ data: { tenantId, planVersionId: await trialPlanVersionId(tx) } });
      const roles = await seedDefaultRoles(tx, tenantId, input.actorUserId);
      await seedDocumentCategories(tx, tenantId);
      const invitationId = await createOwnerInvitation(tx, {
        tenantId,
        ownerRoleId: roles.account_owner,
        email: input.ownerEmail,
        appUrl: input.appUrl,
        now,
      });
      const actor: AuditActor = {
        tenantId,
        userId: input.actorUserId,
        membershipId: null,
        isPlatform: true,
        ...input.meta,
      };
      await audit(tx, actor, {
        action: "tenant.create",
        entityType: "tenant",
        entityId: tenantId,
        changes: { slug: [null, input.slug], name: [null, input.name], ownerInvitationId: [null, invitationId] },
      });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw SLUG_TAKEN_PLATFORM;
    throw error;
  }
  return { tenantId, slug: input.slug };
}

/**
 * Copies the role templates into a new tenant (PERMISSIONS §6). The owner role has no
 * permission rows: it holds every permission in code and can't be edited.
 */
export async function seedDefaultRoles(
  tx: Tx,
  tenantId: string,
  createdBy: string,
): Promise<Record<RoleTemplateCode, string>> {
  const ids = {} as Record<RoleTemplateCode, string>;
  for (const code of ROLE_TEMPLATE_CODES) ids[code] = uuidv7();

  await tx.role.createMany({
    data: ROLE_TEMPLATE_CODES.map((code) => {
      const t = ROLE_TEMPLATES[code];
      return {
        id: ids[code],
        tenantId,
        nameAr: t.nameAr,
        nameEn: t.nameEn,
        templateCode: code,
        isOwnerRole: t.isOwnerRole,
        sensitiveOptIn: t.sensitiveOptIn,
        createdBy,
      };
    }),
  });
  await tx.rolePermission.createMany({
    data: ROLE_TEMPLATE_CODES.filter((code) => !ROLE_TEMPLATES[code].isOwnerRole).flatMap((code) =>
      ROLE_TEMPLATES[code].permissions.map((permissionCode) => ({ tenantId, roleId: ids[code], permissionCode })),
    ),
  });
  return ids;
}

/**
 * Copies the Saudi document categories into a new tenant (MODULES F): the same list the
 * Phase 8 migration gave existing tenants. Tenants edit or add categories afterwards.
 */
export async function seedDocumentCategories(tx: Tx, tenantId: string): Promise<void> {
  await tx.documentCategory.createMany({
    data: DOCUMENT_CATEGORY_PRESETS.map((p) => ({
      tenantId,
      code: p.code,
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      tracksExpiry: p.tracksExpiry,
      reminderOffsets: p.tracksExpiry ? [...DEFAULT_REMINDER_OFFSETS] : [],
      sensitivity: p.sensitivity,
      appliesTo: "employee" as const,
      presetCode: `sa.${p.code}`,
    })),
  });
}

/** Called when the user verifies their address: their pending workspaces start the trial. */
export async function activatePendingTenants(db: DbClient, userId: string, now = new Date()): Promise<void> {
  const pending = await withUser(db, userId, (tx) =>
    tx.tenantMembership.findMany({
      where: { userId, status: "active", tenant: { status: "pending_verification" } },
      select: { id: true, tenantId: true },
    }),
  );
  for (const m of pending) {
    await withTenant(db, { tenantId: m.tenantId, userId }, async (tx) => {
      const updated = await tx.tenant.updateMany({
        where: { id: m.tenantId, status: "pending_verification" },
        data: { status: "trialing", trialEndsAt: addDays(now, TRIAL_DAYS) },
      });
      if (updated.count === 1) {
        await audit(
          tx,
          { tenantId: m.tenantId, userId, membershipId: m.id, ip: null, userAgent: null, requestId: null },
          {
            action: "tenant.trial_start",
            entityType: "tenant",
            entityId: m.tenantId,
            changes: { status: ["pending_verification", "trialing"] },
          },
        );
      }
    });
  }
}

export type WorkspaceSummary = { slug: string; name: string; status: string };

/** The user's workspaces, for the tenant picker (PRD §3.2). */
export async function listMyWorkspaces(db: DbClient, userId: string): Promise<WorkspaceSummary[]> {
  const rows = await withUser(db, userId, (tx) =>
    tx.tenantMembership.findMany({
      where: {
        userId,
        status: "active",
        tenant: { status: { in: ["trialing", "active", "past_due", "suspended"] } },
      },
      select: { tenant: { select: { slug: true, name: true, status: true } } },
      orderBy: { createdAt: "asc" },
    }),
  );
  return rows.map((r) => r.tenant);
}

/** For the signup form: is this workspace address still free? (Checked again on create.) */
export async function isSlugAvailable(slug: string): Promise<boolean> {
  return !(await slugTaken(slug));
}

/**
 * True when the user ID names a real account. A duplicate signup gets a synthetic user back
 * from BetterAuth (so the form can't reveal registered addresses); no workspace is created for it.
 */
export async function userExists(db: DbClient, userId: string): Promise<boolean> {
  return (await db.user.count({ where: { id: userId } })) > 0;
}

/** Workspaces still waiting for the owner's address to be verified. */
export async function hasPendingWorkspace(db: DbClient, userId: string): Promise<boolean> {
  const n = await withUser(db, userId, (tx) =>
    tx.tenantMembership.count({ where: { userId, status: "active", tenant: { status: "pending_verification" } } }),
  );
  return n > 0;
}

function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86_400_000);
}
