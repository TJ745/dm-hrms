import "server-only";
import { pastAbsoluteLimit, revokedForTenant } from "@dmhr/auth";
import { type DbClient, type TenantStatus, type Tx, setTenant, withTenant, withUser } from "@dmhr/database";
import {
  type Access,
  type Grant,
  MODULES,
  PERMISSION_CODES,
  type PermissionCode,
  type Scope,
  type Target,
  can,
  hasPermission,
  isPermissionCode,
  resolveAccess,
} from "@dmhr/permissions";
import { DomainError } from "./result";

/**
 * Everything the DAL needs to act for a member in one tenant (ARCHITECTURE §5.2). Built once
 * per request by `resolveTenantContext`, from the URL slug and the session, never from
 * anything else the browser sends (master prompt: never trust tenant IDs from the browser).
 */
export type TenantContext = {
  userId: string;
  sessionId: string;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  tenantStatus: TenantStatus;
  trialEndsAt: Date | null;
  membershipId: string;
  employeeId: string | null;
  isOwner: boolean;
  isSupportGrant: boolean;
  access: Access;
  /** Suspended tenant: account owners may reach billing and export only (PRD §3.3). */
  restricted: boolean;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  /** Injected clock (TESTING.md §11). */
  now: () => Date;
};

export type ResolveInput = {
  userId: string;
  session: { id: string; createdAt: Date };
  slug: string;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  now?: () => Date;
};

export type ForbiddenReason = "deactivated" | "session_revoked" | "suspended" | "pending" | "expired";
export type Resolution =
  { kind: "ok"; ctx: TenantContext } | { kind: "not_found" } | { kind: "forbidden"; reason: ForbiddenReason };

/** Permissions a restricted (suspended) tenant's owners keep. */
const RESTRICTED_ALLOWED: ReadonlySet<PermissionCode> = new Set(["tenant.billing.manage", "tenant.data.export"]);

/**
 * Resolves the tenant context. A slug that doesn't exist and a tenant the user doesn't
 * belong to give the same answer, so outsiders can't tell whether a tenant exists.
 */
export async function resolveTenantContext(db: DbClient, input: ResolveInput): Promise<Resolution> {
  const now = input.now ?? (() => new Date());
  if (pastAbsoluteLimit(input.session.createdAt, now())) return { kind: "forbidden", reason: "session_revoked" };

  return withUser(db, input.userId, async (tx) => {
    // RLS (class TM): only this user's memberships and their tenants are visible here.
    const membership = await tx.tenantMembership.findFirst({
      where: { userId: input.userId, tenant: { slug: input.slug } },
      include: { tenant: true },
    });
    if (!membership) return { kind: "not_found" } as const;
    const { tenant } = membership;
    if (tenant.status === "purged" || tenant.status === "cancelled") return { kind: "not_found" } as const;
    if (membership.status === "invited") return { kind: "not_found" } as const;
    if (membership.status === "deactivated") return { kind: "forbidden", reason: "deactivated" } as const;
    if (membership.expiresAt && membership.expiresAt <= now()) return { kind: "forbidden", reason: "expired" } as const;
    if (revokedForTenant(input.session.createdAt, membership.sessionsRevokedAt)) {
      return { kind: "forbidden", reason: "session_revoked" } as const;
    }
    if (tenant.status === "pending_verification") return { kind: "forbidden", reason: "pending" } as const;

    await setTenant(tx, tenant.id);
    const access = await loadAccess(tx, membership.id, membership.employeeId);
    if (tenant.status === "suspended" && !access.isOwner) return { kind: "forbidden", reason: "suspended" } as const;

    // Tenant-visible access history: the first access per session (DATABASE.md §3.5).
    await tx.tenantAccessEvent.createMany({
      data: [
        {
          tenantId: tenant.id,
          membershipId: membership.id,
          sessionId: input.session.id,
          ip: input.ip,
          userAgent: input.userAgent?.slice(0, 500) ?? null,
        },
      ],
      skipDuplicates: true,
    });

    const ctx: TenantContext = {
      userId: input.userId,
      sessionId: input.session.id,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      tenantStatus: tenant.status,
      trialEndsAt: tenant.trialEndsAt,
      membershipId: membership.id,
      employeeId: membership.employeeId,
      isOwner: access.isOwner,
      isSupportGrant: membership.isSupportGrant,
      access,
      restricted: tenant.status === "suspended",
      ip: input.ip,
      userAgent: input.userAgent,
      requestId: input.requestId,
      now,
    };
    return { kind: "ok", ctx } as const;
  });
}

/**
 * The member's effective access (PERMISSIONS §1–2). The owner role holds every permission
 * in code: it has no role_permission rows and can't be edited. Every module is enabled
 * until plans and feature flags arrive in Phase 6.
 */
export async function loadAccess(tx: Tx, membershipId: string, employeeId: string | null): Promise<Access> {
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
    enabledModules: MODULES,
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

/**
 * The DAL's permission gate (ARCHITECTURE §8.1 step 2). Without the permission: FORBIDDEN.
 * With it, but the target outside the member's scope: NOT_FOUND, so the record's existence
 * isn't revealed (PERMISSIONS §2).
 */
export function requirePermission(ctx: TenantContext, code: PermissionCode, target?: Target): void {
  if (ctx.restricted && !RESTRICTED_ALLOWED.has(code)) throw new DomainError("TENANT_SUSPENDED");
  if (!hasPermission(ctx.access, code)) throw new DomainError("FORBIDDEN");
  if (target && !can(ctx.access, code, target)) throw new DomainError("NOT_FOUND");
}

/** For navigation and buttons: actions the member can't take aren't rendered (DESIGN_SYSTEM §7.4). */
export function allows(ctx: TenantContext, code: PermissionCode): boolean {
  if (ctx.restricted && !RESTRICTED_ALLOWED.has(code)) return false;
  return hasPermission(ctx.access, code);
}

/** Runs `fn` in the context's tenant transaction (RLS on, as the member's user). */
export function inTenant<T>(db: DbClient, ctx: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withTenant(db, { tenantId: ctx.tenantId, userId: ctx.userId }, fn);
}
