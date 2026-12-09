import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { type DbClient, Prisma, type Tx, withTenant } from "@dmhr/database";
import { isLocale } from "@dmhr/i18n";
import {
  type Access,
  MODULES,
  PERMISSION_CODES,
  type PermissionCode,
  type Target,
  isPermissionCode,
  permissionDef,
  resolveAccess,
  ungrantable,
} from "@dmhr/permissions";
import {
  type AssignRoleInput,
  INVITATION_GRANTS_SCHEMA_VERSION,
  type InviteMemberInput,
  type RoleGrantInput,
  type ScopeInput,
  invitationRoleGrants,
} from "@dmhr/validation";
import { loadEntitlements } from "@dmhr/billing";
import { type AuditActor, audit } from "../audit";
import { type TenantContext, allows, inTenant, loadAccess, requirePermission, toScope } from "../context";
import { assertAdminCapacity, assertCanReactivate } from "../limits";
import { enqueue } from "../outbox";
import { invitationTenant } from "../platform/lookups";
import { consume } from "../rate-limit";
import { DomainError } from "../result";
import { employeeTarget } from "./employees/access";
import { departmentPath } from "./organization/scope";

/** Invitation links stay valid for seven days. */
export const INVITATION_TTL_DAYS = 7;

export type MemberSummary = {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  status: "invited" | "active" | "deactivated";
  isOwner: boolean;
  version: number;
  joinedAt: Date;
  roles: {
    assignmentId: string;
    roleId: string;
    nameAr: string;
    nameEn: string;
    scope: ScopeInput;
    /** The company, branch or department of a narrower scope. */
    scopeName: { nameAr: string; nameEn: string; active: boolean } | null;
    includeSensitive: boolean;
  }[];
};

const MEMBER_READERS = ["user.view", "user.manage", "user.invite", "role.assign"] as const;

function requireMemberRead(ctx: TenantContext) {
  if (!MEMBER_READERS.some((code) => allows(ctx, code))) requirePermission(ctx, "user.view");
}

const memberSelect = {
  id: true,
  userId: true,
  status: true,
  version: true,
  createdAt: true,
  user: { select: { name: true, email: true } },
  roles: {
    select: {
      id: true,
      roleId: true,
      scopeType: true,
      companyId: true,
      branchId: true,
      departmentId: true,
      includeSensitive: true,
      role: { select: { nameAr: true, nameEn: true, isOwnerRole: true } },
      company: { select: { nameAr: true, nameEn: true, active: true } },
      branch: { select: { nameAr: true, nameEn: true, active: true } },
      department: { select: { nameAr: true, nameEn: true, active: true } },
    },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.TenantMembershipSelect;

type MemberRow = Prisma.TenantMembershipGetPayload<{ select: typeof memberSelect }>;

function toSummary(m: MemberRow): MemberSummary {
  return {
    membershipId: m.id,
    userId: m.userId,
    name: m.user.name,
    email: m.user.email,
    status: m.status,
    version: m.version,
    joinedAt: m.createdAt,
    isOwner: m.roles.some((r) => r.role.isOwnerRole),
    roles: m.roles.map((r) => ({
      assignmentId: r.id,
      roleId: r.roleId,
      nameAr: r.role.nameAr,
      nameEn: r.role.nameEn,
      scope: toScope(r),
      scopeName: r.company ?? r.branch ?? r.department ?? null,
      includeSensitive: r.includeSensitive,
    })),
  };
}

export async function listMembers(db: DbClient, ctx: TenantContext): Promise<MemberSummary[]> {
  requireMemberRead(ctx);
  const rows = await inTenant(db, ctx, (tx) =>
    tx.tenantMembership.findMany({
      where: { tenantId: ctx.tenantId, isSupportGrant: false },
      select: memberSelect,
      orderBy: { createdAt: "asc" },
    }),
  );
  return rows.map(toSummary);
}

export async function getMember(db: DbClient, ctx: TenantContext, membershipId: string): Promise<MemberSummary> {
  requireMemberRead(ctx);
  const row = await inTenant(db, ctx, (tx) =>
    tx.tenantMembership.findFirst({
      where: { tenantId: ctx.tenantId, id: membershipId, isSupportGrant: false },
      select: memberSelect,
    }),
  );
  if (!row) throw new DomainError("NOT_FOUND");
  return toSummary(row);
}

export type InvitationSummary = {
  id: string;
  email: string;
  expiresAt: Date;
  createdAt: Date;
  invitedBy: string;
  expired: boolean;
};

export async function listOpenInvitations(db: DbClient, ctx: TenantContext): Promise<InvitationSummary[]> {
  requireMemberRead(ctx);
  const rows = await inTenant(db, ctx, (tx) =>
    tx.invitation.findMany({
      where: { tenantId: ctx.tenantId, acceptedAt: null, revokedAt: null },
      select: {
        id: true,
        email: true,
        expiresAt: true,
        createdAt: true,
        invitedBy: { select: { user: { select: { name: true } } } },
      },
      orderBy: { createdAt: "desc" },
    }),
  );
  const now = ctx.now();
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    expiresAt: r.expiresAt,
    createdAt: r.createdAt,
    // A super admin's invitation (platform-created tenant) has no inviting member.
    invitedBy: r.invitedBy?.user.name ?? PLATFORM_NAME,
    expired: r.expiresAt <= now,
  }));
}

// ---------------------------------------------------------------------------------------
// Grant validation (PERMISSIONS §7)
// ---------------------------------------------------------------------------------------

/** The membership_role columns of a scope. */
export function scopeColumns(scope: ScopeInput) {
  return {
    scopeType: scope.type,
    companyId: scope.type === "company" ? scope.companyId : null,
    branchId: scope.type === "branch" ? scope.branchId : null,
    departmentId: scope.type === "department" ? scope.departmentId : null,
  };
}

/**
 * Where a scope sits in the organization, for the escalation check. The company, branch or
 * department must exist in this tenant and be active (with an active company); otherwise
 * NOT_FOUND.
 */
async function scopeTarget(tx: Tx, tenantId: string, scope: ScopeInput): Promise<Target & { tenantWide?: boolean }> {
  switch (scope.type) {
    case "tenant":
      return { tenantWide: true };
    case "company": {
      const c = await tx.company.findFirst({ where: { tenantId, id: scope.companyId, active: true } });
      if (!c) throw new DomainError("NOT_FOUND");
      return { companyId: c.id };
    }
    case "branch": {
      const b = await tx.branch.findFirst({
        where: { tenantId, id: scope.branchId, active: true, company: { active: true } },
      });
      if (!b) throw new DomainError("NOT_FOUND");
      return { companyId: b.companyId, branchId: b.id };
    }
    case "department": {
      const d = await tx.department.findFirst({
        where: { tenantId, id: scope.departmentId, active: true, company: { active: true } },
      });
      if (!d) throw new DomainError("NOT_FOUND");
      return { companyId: d.companyId, departmentPath: await departmentPath(tx, tenantId, d.id) };
    }
  }
}

/**
 * Checks that `grantor` may give this role at this scope, and returns what to store.
 * - The scope's company, branch or department must exist and be active.
 * - The owner role is tenant-wide only: it holds every permission everywhere.
 * - Only account owners grant the owner role (§7.3).
 * - No escalation: every permission must be one the grantor holds at that scope (§7.1).
 * - `includeSensitive` only means something for roles that opt in (Auditor, Q11).
 */
async function validateGrant(
  tx: Tx,
  tenantId: string,
  grantor: Access,
  grant: RoleGrantInput,
): Promise<{ roleId: string; includeSensitive: boolean; isOwnerRole: boolean; scope: ScopeInput }> {
  const target = await scopeTarget(tx, tenantId, grant.scope);
  const role = await tx.role.findFirst({
    where: { tenantId, id: grant.roleId, active: true },
    include: { permissions: { select: { permissionCode: true } } },
  });
  if (!role) throw new DomainError("NOT_FOUND");
  if (role.isOwnerRole && !grantor.isOwner) throw new DomainError("FORBIDDEN", "errors.roles.ownerOnly");
  if (role.isOwnerRole && grant.scope.type !== "tenant")
    throw new DomainError("BUSINESS_RULE", "errors.roles.ownerTenantWide");

  const includeSensitive = role.sensitiveOptIn && grant.includeSensitive;
  let codes: PermissionCode[] = role.isOwnerRole
    ? [...PERMISSION_CODES]
    : role.permissions.map((p) => p.permissionCode).filter(isPermissionCode);
  if (role.sensitiveOptIn && !includeSensitive) codes = codes.filter((c) => !permissionDef(c).sensitive);
  const missing = ungrantable(grantor, codes, target);
  if (missing.length > 0) throw new DomainError("FORBIDDEN", "errors.roles.escalation", { count: missing.length });

  return { roleId: role.id, includeSensitive, isOwnerRole: role.isOwnerRole, scope: grant.scope };
}

/**
 * Serialises changes that can remove an owner (two owners removing each other at the same
 * moment) and enforces "at least one active account owner" (PERMISSIONS §7.2).
 */
async function assertOwnerRemains(
  tx: Tx,
  tenantId: string,
  change: { excludeMembership?: string; excludeAssignment?: string },
) {
  await tx.$queryRaw`SELECT id FROM tenant WHERE id = ${tenantId}::uuid FOR UPDATE`;
  const owners = await tx.membershipRole.count({
    where: {
      tenantId,
      role: { isOwnerRole: true },
      membership: { status: "active", isSupportGrant: false },
      ...(change.excludeMembership ? { membershipId: { not: change.excludeMembership } } : {}),
      ...(change.excludeAssignment ? { id: { not: change.excludeAssignment } } : {}),
    },
  });
  if (owners === 0) throw new DomainError("BUSINESS_RULE", "errors.members.lastOwner");
}

// ---------------------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------------------

/** Shown as the inviter of invitations a super admin sent: the product's name. */
const PLATFORM_NAME = "Dm HR";

/**
 * The grantor of an invitation created by a super admin for a new tenant's owner (Phase 6):
 * it may grant any role, like an account owner. Only platform code creates such invitations.
 */
const PLATFORM_INVITER = resolveAccess({
  isOwner: true,
  employeeId: null,
  enabledModules: MODULES,
  grants: [
    {
      roleId: "platform",
      permissions: PERMISSION_CODES,
      scope: { type: "tenant" },
      sensitiveOptIn: false,
      includeSensitive: true,
    },
  ],
});

function newToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function sendInvitationEmail(
  tx: Tx,
  ctx: { tenantId: string; userId: string | null },
  input: { email: string; token: string; appUrl: string },
) {
  // One query at a time: a transaction runs on a single connection.
  const tenant = await tx.tenant.findUniqueOrThrow({
    where: { id: ctx.tenantId },
    select: { name: true, defaultLocale: true },
  });
  const inviter = ctx.userId
    ? await tx.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { name: true } })
    : { name: PLATFORM_NAME };
  const invitee = await tx.user.findUnique({ where: { email: input.email }, select: { locale: true } });
  const locale = isLocale(invitee?.locale)
    ? invitee.locale
    : isLocale(tenant.defaultLocale)
      ? tenant.defaultLocale
      : "ar";
  await enqueue(tx, ctx.tenantId, {
    type: "email.send",
    payload: {
      to: input.email,
      locale,
      template: "invitation",
      params: {
        tenantName: tenant.name,
        inviterName: inviter.name,
        link: `${input.appUrl}/invite/${input.token}`,
        expiresInDays: String(INVITATION_TTL_DAYS),
      },
    },
  });
}

/**
 * The owner invitation of a tenant a super admin created (MODULES A): the account owner role,
 * granted on acceptance by PLATFORM_INVITER. The inviter shown is the product's name.
 */
export async function createOwnerInvitation(
  tx: Tx,
  input: { tenantId: string; ownerRoleId: string; email: string; appUrl: string; now: Date },
): Promise<string> {
  const { token, tokenHash } = newToken();
  const grants = [{ roleId: input.ownerRoleId, scope: { type: "tenant" as const }, includeSensitive: false }];
  const invitation = await tx.invitation.create({
    data: {
      tenantId: input.tenantId,
      email: input.email,
      tokenHash,
      roleGrants: grants,
      schemaVersion: INVITATION_GRANTS_SCHEMA_VERSION,
      invitedByMembershipId: null,
      expiresAt: new Date(input.now.getTime() + INVITATION_TTL_DAYS * 86_400_000),
    },
    select: { id: true },
  });
  await sendInvitationEmail(
    tx,
    { tenantId: input.tenantId, userId: null },
    { email: input.email, token, appUrl: input.appUrl },
  );
  return invitation.id;
}

/** Invites someone by email (MODULES D) with the roles they get on accepting. */
export async function inviteMember(
  db: DbClient,
  ctx: TenantContext,
  input: InviteMemberInput,
  appUrl: string,
): Promise<{ invitationId: string }> {
  requirePermission(ctx, "user.invite");
  requirePermission(ctx, "role.assign");
  await consume(db, "invitePerMember", ctx.membershipId);

  try {
    return await inTenant(db, ctx, async (tx) => {
      const grants = [];
      for (const grant of input.roleGrants) {
        const valid = await validateGrant(tx, ctx.tenantId, ctx.access, grant);
        grants.push({ roleId: valid.roleId, scope: grant.scope, includeSensitive: valid.includeSensitive });
      }
      await assertAdminCapacity(tx, ctx.tenantId, ctx.entitlements?.limits, { roleIds: grants.map((g) => g.roleId) });

      const existingUser = await tx.user.findUnique({ where: { email: input.email }, select: { id: true } });
      if (existingUser) {
        const member = await tx.tenantMembership.findFirst({
          where: { tenantId: ctx.tenantId, userId: existingUser.id, status: "active" },
          select: { id: true },
        });
        if (member) throw new DomainError("BUSINESS_RULE", "errors.members.alreadyMember");
      }

      const { token, tokenHash } = newToken();
      const invitation = await tx.invitation.create({
        data: {
          tenantId: ctx.tenantId,
          email: input.email,
          tokenHash,
          roleGrants: grants,
          schemaVersion: INVITATION_GRANTS_SCHEMA_VERSION,
          invitedByMembershipId: ctx.membershipId,
          expiresAt: new Date(ctx.now().getTime() + INVITATION_TTL_DAYS * 86_400_000),
        },
        select: { id: true },
      });
      await sendInvitationEmail(tx, ctx, { email: input.email, token, appUrl });
      await audit(tx, ctx, {
        action: "invitation.create",
        entityType: "invitation",
        entityId: invitation.id,
        changes: { email: [null, input.email], roleGrants: [null, grants] },
      });
      return { invitationId: invitation.id };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new DomainError("BUSINESS_RULE", "errors.members.alreadyInvited");
    }
    throw error;
  }
}

/**
 * Self-service access for an employee (D46): HR invites from the employee's record. The
 * account gets the Employee role at the employee's company and is linked to the record (the
 * self scope). Gated by employee.update on the employee; the role is still checked for
 * escalation. Someone already in the tenant is linked at once instead of invited.
 */
export async function inviteEmployee(
  db: DbClient,
  ctx: TenantContext,
  input: { employeeId: string; email: string },
  appUrl: string,
): Promise<{ invitationId: string | null; linked: boolean }> {
  requirePermission(ctx, "employee.update");
  await consume(db, "invitePerMember", ctx.membershipId);
  try {
    return await inTenant(db, ctx, async (tx) => {
      const employee = await tx.employee.findFirst({
        where: { tenantId: ctx.tenantId, id: input.employeeId, deletedAt: null },
        select: { id: true, status: true },
      });
      if (!employee) throw new DomainError("NOT_FOUND");
      const { target, position } = await employeeTarget(tx, ctx, employee.id);
      requirePermission(ctx, "employee.update", target);
      if (employee.status === "exited" || !position)
        throw new DomainError("BUSINESS_RULE", "errors.employees.notEmployed");
      if ((await tx.tenantMembership.count({ where: { tenantId: ctx.tenantId, employeeId: employee.id } })) > 0) {
        throw new DomainError("BUSINESS_RULE", "errors.employees.alreadyLinked");
      }
      const role = await tx.role.findFirst({
        where: { tenantId: ctx.tenantId, templateCode: "employee", active: true },
        select: { id: true },
      });
      if (!role) throw new DomainError("BUSINESS_RULE", "errors.employees.noEmployeeRole");
      const grant = {
        roleId: role.id,
        scope: { type: "company" as const, companyId: position.companyId },
        includeSensitive: false,
      };
      const valid = await validateGrant(tx, ctx.tenantId, ctx.access, grant);

      const existingUser = await tx.user.findUnique({ where: { email: input.email }, select: { id: true } });
      const member = existingUser
        ? await tx.tenantMembership.findFirst({
            where: { tenantId: ctx.tenantId, userId: existingUser.id, status: "active", isSupportGrant: false },
            select: { id: true, employeeId: true },
          })
        : null;
      if (member) {
        if (member.employeeId) throw new DomainError("BUSINESS_RULE", "errors.employees.memberLinkedElsewhere");
        await tx.tenantMembership.update({
          where: { id: member.id },
          data: { employeeId: employee.id, updatedBy: ctx.userId, version: { increment: 1 } },
        });
        await tx.membershipRole.createMany({
          data: [
            {
              tenantId: ctx.tenantId,
              membershipId: member.id,
              roleId: valid.roleId,
              ...scopeColumns(grant.scope),
              includeSensitive: false,
              createdBy: ctx.userId,
            },
          ],
          skipDuplicates: true,
        });
        await audit(tx, ctx, {
          action: "membership.link_employee",
          entityType: "membership",
          entityId: member.id,
          changes: { employeeId: [null, employee.id] },
        });
        return { invitationId: null, linked: true };
      }

      const { token, tokenHash } = newToken();
      const invitation = await tx.invitation.create({
        data: {
          tenantId: ctx.tenantId,
          email: input.email,
          tokenHash,
          roleGrants: [grant],
          schemaVersion: INVITATION_GRANTS_SCHEMA_VERSION,
          employeeId: employee.id,
          invitedByMembershipId: ctx.membershipId,
          expiresAt: new Date(ctx.now().getTime() + INVITATION_TTL_DAYS * 86_400_000),
        },
        select: { id: true },
      });
      await sendInvitationEmail(tx, ctx, { email: input.email, token, appUrl });
      await audit(tx, ctx, {
        action: "invitation.create",
        entityType: "invitation",
        entityId: invitation.id,
        changes: { email: [null, input.email], employeeId: [null, employee.id], roleGrants: [null, [grant]] },
      });
      return { invitationId: invitation.id, linked: false };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new DomainError("BUSINESS_RULE", "errors.members.alreadyInvited");
    }
    throw error;
  }
}

/** Sends the invitation again with a fresh link and expiry; the old link stops working. */
export async function resendInvitation(
  db: DbClient,
  ctx: TenantContext,
  invitationId: string,
  appUrl: string,
): Promise<void> {
  requirePermission(ctx, "user.invite");
  await consume(db, "invitePerMember", ctx.membershipId);
  await inTenant(db, ctx, async (tx) => {
    const inv = await tx.invitation.findFirst({
      where: { tenantId: ctx.tenantId, id: invitationId, acceptedAt: null, revokedAt: null },
      select: { id: true, email: true },
    });
    if (!inv) throw new DomainError("NOT_FOUND");
    const { token, tokenHash } = newToken();
    await tx.invitation.update({
      where: { id: inv.id },
      data: { tokenHash, expiresAt: new Date(ctx.now().getTime() + INVITATION_TTL_DAYS * 86_400_000) },
    });
    await sendInvitationEmail(tx, ctx, { email: inv.email, token, appUrl });
    await audit(tx, ctx, { action: "invitation.resend", entityType: "invitation", entityId: inv.id });
  });
}

export async function revokeInvitation(db: DbClient, ctx: TenantContext, invitationId: string): Promise<void> {
  requirePermission(ctx, "user.invite");
  await inTenant(db, ctx, async (tx) => {
    const updated = await tx.invitation.updateMany({
      where: { tenantId: ctx.tenantId, id: invitationId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: ctx.now() },
    });
    if (updated.count === 0) throw new DomainError("NOT_FOUND");
    await audit(tx, ctx, { action: "invitation.revoke", entityType: "invitation", entityId: invitationId });
  });
}

export type InvitationPreview = { tenantName: string; email: string; inviterName: string; status: "open" | "invalid" };

/**
 * What the invite page shows before acceptance. Every unusable link (unknown, expired,
 * revoked, used) looks the same, so links can't be probed.
 */
export async function previewInvitation(
  db: DbClient,
  input: { token: string; userId: string; ip: string | null },
): Promise<InvitationPreview | null> {
  await consume(db, "invitationLookupPerIp", input.ip ?? "unknown");
  const found = await invitationTenant(hashToken(input.token));
  if (!found) return null;
  return withTenant(db, { tenantId: found.tenantId, userId: input.userId }, async (tx) => {
    const inv = await tx.invitation.findFirst({
      where: { tenantId: found.tenantId, id: found.invitationId },
      select: {
        email: true,
        expiresAt: true,
        acceptedAt: true,
        revokedAt: true,
        tenant: { select: { name: true, status: true } },
        invitedBy: { select: { user: { select: { name: true } } } },
      },
    });
    if (!inv) return null;
    const open =
      !inv.acceptedAt &&
      !inv.revokedAt &&
      inv.expiresAt > new Date() &&
      !["suspended", "cancelled", "purged"].includes(inv.tenant.status);
    return {
      tenantName: inv.tenant.name,
      email: inv.email,
      inviterName: inv.invitedBy?.user.name ?? PLATFORM_NAME,
      status: open ? "open" : "invalid",
    };
  });
}

/**
 * Accepts an invitation for the signed-in user (MODULES D). The token is looked up by its
 * hash through the platform client; everything else happens inside the tenant's RLS context.
 * The grants are checked again against the inviter's current access, so an inviter who has
 * since lost rights can't hand them out.
 */
export async function acceptInvitation(
  db: DbClient,
  input: {
    token: string;
    user: { id: string; email: string };
    meta: { ip: string | null; userAgent: string | null; requestId: string | null };
    now?: Date;
  },
): Promise<{ slug: string }> {
  await consume(db, "invitationLookupPerIp", input.meta.ip ?? "unknown");
  const found = await invitationTenant(hashToken(input.token));
  if (!found) throw new DomainError("NOT_FOUND", "errors.invitations.invalid");
  const now = input.now ?? new Date();

  return withTenant(db, { tenantId: found.tenantId, userId: input.user.id }, async (tx) => {
    // Locks the invitation so a double click can't accept it twice.
    await tx.$queryRaw`SELECT id FROM invitation WHERE id = ${found.invitationId}::uuid FOR UPDATE`;
    const inv = await tx.invitation.findFirst({
      where: { tenantId: found.tenantId, id: found.invitationId },
      include: {
        tenant: { select: { slug: true, status: true } },
        invitedBy: { select: { id: true, status: true, employeeId: true } },
      },
    });
    const closed = ["suspended", "cancelled", "purged"].includes(inv?.tenant.status ?? "");
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt <= now || closed) {
      throw new DomainError("NOT_FOUND", "errors.invitations.invalid");
    }
    if (inv.email !== input.user.email.toLowerCase()) {
      throw new DomainError("FORBIDDEN", "errors.invitations.wrongAccount", { email: inv.email });
    }
    // No inviting member: a super admin invited the owner of a tenant they created (platform audit log).
    if (inv.invitedBy && inv.invitedBy.status !== "active")
      throw new DomainError("NOT_FOUND", "errors.invitations.invalid");

    const parsed = invitationRoleGrants.safeParse(inv.roleGrants);
    if (!parsed.success) throw new DomainError("NOT_FOUND", "errors.invitations.invalid");
    const inviterAccess = inv.invitedBy
      ? await loadAccess(tx, inv.invitedBy.id, inv.invitedBy.employeeId)
      : PLATFORM_INVITER;
    const grants = [];
    for (const grant of parsed.data) {
      try {
        grants.push(await validateGrant(tx, found.tenantId, inviterAccess, grant));
      } catch {
        throw new DomainError("NOT_FOUND", "errors.invitations.invalid");
      }
    }

    const existing = await tx.tenantMembership.findFirst({
      where: { tenantId: found.tenantId, userId: input.user.id },
      select: { id: true, status: true },
    });
    const entitlements = await loadEntitlements(tx, found.tenantId);
    await assertAdminCapacity(tx, found.tenantId, entitlements?.limits, {
      roleIds: grants.map((g) => g.roleId),
      membershipId: existing?.id,
    });
    // An employee's invitation (D46) links the account to the record, once.
    if (inv.employeeId) {
      const linked = await tx.tenantMembership.findFirst({
        where: { tenantId: found.tenantId, employeeId: inv.employeeId },
        select: { userId: true },
      });
      const employee = await tx.employee.findFirst({
        where: { tenantId: found.tenantId, id: inv.employeeId, deletedAt: null, status: { not: "exited" } },
        select: { id: true },
      });
      if (!employee || (linked && linked.userId !== input.user.id)) {
        throw new DomainError("NOT_FOUND", "errors.invitations.invalid");
      }
    }
    const existingEmployee = existing
      ? (await tx.tenantMembership.findUniqueOrThrow({ where: { id: existing.id }, select: { employeeId: true } }))
          .employeeId
      : null;
    if (inv.employeeId && existingEmployee && existingEmployee !== inv.employeeId) {
      throw new DomainError("NOT_FOUND", "errors.invitations.invalid");
    }
    const link = inv.employeeId ? { employeeId: inv.employeeId } : {};
    let membershipId: string;
    if (existing) {
      membershipId = existing.id;
      if (existing.status !== "active" || (inv.employeeId && !existingEmployee)) {
        await tx.tenantMembership.update({
          where: { id: existing.id },
          data: { status: "active", ...link, updatedBy: input.user.id, version: { increment: 1 } },
        });
      }
    } else {
      const created = await tx.tenantMembership.create({
        data: { tenantId: found.tenantId, userId: input.user.id, status: "active", ...link, createdBy: input.user.id },
        select: { id: true },
      });
      membershipId = created.id;
    }

    await tx.membershipRole.createMany({
      data: grants.map((g) => ({
        tenantId: found.tenantId,
        membershipId,
        roleId: g.roleId,
        ...scopeColumns(g.scope),
        includeSensitive: g.includeSensitive,
        createdBy: input.user.id,
      })),
      skipDuplicates: true,
    });
    await tx.invitation.update({ where: { id: inv.id }, data: { acceptedAt: now } });

    const actor: AuditActor = { tenantId: found.tenantId, userId: input.user.id, membershipId, ...input.meta };
    await audit(tx, actor, {
      action: "invitation.accept",
      entityType: "membership",
      entityId: membershipId,
      changes: { invitationId: inv.id, roles: grants.map((g) => g.roleId), employeeId: inv.employeeId },
    });
    return { slug: inv.tenant.slug };
  });
}

// ---------------------------------------------------------------------------------------
// Membership lifecycle
// ---------------------------------------------------------------------------------------

async function findTarget(tx: Tx, ctx: TenantContext, membershipId: string) {
  const m = await tx.tenantMembership.findFirst({
    where: { tenantId: ctx.tenantId, id: membershipId, isSupportGrant: false },
    select: { id: true, userId: true, status: true, roles: { select: { role: { select: { isOwnerRole: true } } } } },
  });
  if (!m) throw new DomainError("NOT_FOUND");
  const isOwner = m.roles.some((r) => r.role.isOwnerRole);
  // Only account owners act on account owners (PERMISSIONS §7.3).
  if (isOwner && !ctx.isOwner) throw new DomainError("FORBIDDEN", "errors.roles.ownerOnly");
  return { ...m, isOwner };
}

/**
 * Deactivation is immediate (PERMISSIONS §7.4): the member's sessions stop opening this
 * tenant at once, and their open sockets are closed.
 */
export async function deactivateMember(db: DbClient, ctx: TenantContext, membershipId: string): Promise<void> {
  requirePermission(ctx, "user.manage");
  if (membershipId === ctx.membershipId) throw new DomainError("BUSINESS_RULE", "errors.members.notYourself");
  await inTenant(db, ctx, async (tx) => {
    const target = await findTarget(tx, ctx, membershipId);
    if (target.status === "deactivated") return;
    if (target.isOwner) await assertOwnerRemains(tx, ctx.tenantId, { excludeMembership: target.id });
    const now = ctx.now();
    await tx.tenantMembership.update({
      where: { id: target.id },
      data: { status: "deactivated", sessionsRevokedAt: now, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await enqueue(tx, ctx.tenantId, {
      type: "session.revoked",
      payload: { userId: target.userId, tenantId: ctx.tenantId },
    });
    await audit(tx, ctx, {
      action: "membership.deactivate",
      entityType: "membership",
      entityId: target.id,
      changes: { status: [target.status, "deactivated"] },
    });
  });
}

export async function reactivateMember(db: DbClient, ctx: TenantContext, membershipId: string): Promise<void> {
  requirePermission(ctx, "user.manage");
  await inTenant(db, ctx, async (tx) => {
    const target = await findTarget(tx, ctx, membershipId);
    if (target.status === "active") return;
    await assertCanReactivate(tx, ctx.tenantId, ctx.entitlements?.limits, target.id);
    await tx.tenantMembership.update({
      where: { id: target.id },
      data: { status: "active", updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: "membership.reactivate",
      entityType: "membership",
      entityId: target.id,
      changes: { status: [target.status, "active"] },
    });
  });
}

/** Ends the member's sessions in this tenant only (MODULES D: admins revoke a user's sessions). */
export async function revokeMemberSessions(db: DbClient, ctx: TenantContext, membershipId: string): Promise<void> {
  requirePermission(ctx, "user.manage");
  await inTenant(db, ctx, async (tx) => {
    const target = await findTarget(tx, ctx, membershipId);
    await tx.tenantMembership.update({
      where: { id: target.id },
      data: { sessionsRevokedAt: ctx.now(), updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await enqueue(tx, ctx.tenantId, {
      type: "session.revoked",
      payload: { userId: target.userId, tenantId: ctx.tenantId },
    });
    await audit(tx, ctx, { action: "membership.revoke_sessions", entityType: "membership", entityId: target.id });
  });
}

export async function assignRole(
  db: DbClient,
  ctx: TenantContext,
  input: AssignRoleInput,
): Promise<{ assignmentId: string }> {
  requirePermission(ctx, "role.assign");
  try {
    return await inTenant(db, ctx, async (tx) => {
      const target = await tx.tenantMembership.findFirst({
        where: { tenantId: ctx.tenantId, id: input.membershipId, isSupportGrant: false },
        select: { id: true, status: true },
      });
      if (!target) throw new DomainError("NOT_FOUND");
      if (target.status !== "active") throw new DomainError("BUSINESS_RULE", "errors.members.notActive");
      const grant = await validateGrant(tx, ctx.tenantId, ctx.access, input);
      await assertAdminCapacity(tx, ctx.tenantId, ctx.entitlements?.limits, {
        roleIds: [grant.roleId],
        membershipId: target.id,
      });
      const created = await tx.membershipRole.create({
        data: {
          tenantId: ctx.tenantId,
          membershipId: target.id,
          roleId: grant.roleId,
          ...scopeColumns(input.scope),
          includeSensitive: grant.includeSensitive,
          createdBy: ctx.userId,
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "membership_role.grant",
        entityType: "membership",
        entityId: target.id,
        changes: {
          roleId: [null, grant.roleId],
          scope: [null, input.scope],
          includeSensitive: [null, grant.includeSensitive],
        },
      });
      return { assignmentId: created.id };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new DomainError("BUSINESS_RULE", "errors.members.alreadyAssigned");
    }
    throw error;
  }
}

export async function removeRoleAssignment(db: DbClient, ctx: TenantContext, assignmentId: string): Promise<void> {
  requirePermission(ctx, "role.assign");
  await inTenant(db, ctx, async (tx) => {
    const a = await tx.membershipRole.findFirst({
      where: { tenantId: ctx.tenantId, id: assignmentId },
      select: {
        id: true,
        membershipId: true,
        roleId: true,
        scopeType: true,
        companyId: true,
        branchId: true,
        departmentId: true,
        role: { select: { isOwnerRole: true } },
      },
    });
    if (!a) throw new DomainError("NOT_FOUND");
    if (a.role.isOwnerRole) {
      if (!ctx.isOwner) throw new DomainError("FORBIDDEN", "errors.roles.ownerOnly");
      await assertOwnerRemains(tx, ctx.tenantId, { excludeAssignment: a.id });
    }
    await tx.membershipRole.delete({ where: { id: a.id } });
    await audit(tx, ctx, {
      action: "membership_role.revoke",
      entityType: "membership",
      entityId: a.membershipId,
      changes: { roleId: [a.roleId, null], scope: [toScope(a), null] },
    });
  });
}
