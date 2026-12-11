import "server-only";
import { payrollSettingsOn } from "@dmhr/attendance";
import { pastAbsoluteLimit, revokedForTenant } from "@dmhr/auth";
import { addDays, localDate } from "@dmhr/business-logic";
import { type Entitlements, loadEntitlements } from "@dmhr/billing";
import { type DbClient, type TenantStatus, type Tx, setTenant, withTenant, withUser } from "@dmhr/database";
import {
  type Access,
  type Grant,
  type FeatureCode,
  MODULES,
  type ModuleCode,
  moduleEnabled,
  PERMISSION_CODES,
  type PermissionCode,
  type Scope,
  type Target,
  can,
  hasPermission,
  isPermissionCode,
  resolveAccess,
  supportGrant,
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
  /** The approved support-access grant behind a support membership (MODULES A). */
  supportGrant: { id: string; endsAt: Date; includeSensitive: boolean } | null;
  access: Access;
  /** Plan features and limits with overrides (ARCHITECTURE §6.3). */
  entitlements: Entitlements | null;
  /**
   * Suspended or cancelled tenant: account owners may reach billing and export only
   * (PRD §3.3; cancelled tenants keep a read-only export for 90 days).
   */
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
  /** The page being opened, for the audit trail of support sessions. */
  path?: string | null;
  now?: () => Date;
};

export type ForbiddenReason = "deactivated" | "session_revoked" | "suspended" | "cancelled" | "pending" | "expired";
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
    if (tenant.status === "purged") return { kind: "not_found" } as const;
    if (membership.status === "invited") return { kind: "not_found" } as const;
    if (membership.status === "deactivated") return { kind: "forbidden", reason: "deactivated" } as const;
    if (membership.expiresAt && membership.expiresAt <= now()) return { kind: "forbidden", reason: "expired" } as const;
    if (revokedForTenant(input.session.createdAt, membership.sessionsRevokedAt)) {
      return { kind: "forbidden", reason: "session_revoked" } as const;
    }
    if (tenant.status === "pending_verification") return { kind: "forbidden", reason: "pending" } as const;

    await setTenant(tx, tenant.id);
    const entitlements = await loadEntitlements(tx, tenant.id);
    const enabledModules = enabledModulesOf(entitlements);
    let grant: TenantContext["supportGrant"] = null;
    let access: Access;
    if (membership.isSupportGrant) {
      // Support access (MODULES A): read-only, time-limited, approved by an account owner.
      const g = await tx.supportAccessGrant.findFirst({
        where: { membershipId: membership.id, status: "approved", startsAt: { lte: now() }, endsAt: { gt: now() } },
        select: { id: true, endsAt: true, includeSensitive: true },
      });
      if (!g) return { kind: "forbidden", reason: "expired" } as const;
      grant = { id: g.id, endsAt: g.endsAt!, includeSensitive: g.includeSensitive };
      access = resolveAccess({
        isOwner: false,
        employeeId: null,
        enabledModules,
        grants: [supportGrant(g.includeSensitive)],
      });
    } else {
      access = await loadAccess(tx, membership.id, membership.employeeId, enabledModules);
      if (membership.employeeId && !access.isOwner)
        access = limitExited(access, await exitedAccess(tx, tenant.id, membership.employeeId, now()));
    }
    const restricted = tenant.status === "suspended" || tenant.status === "cancelled";
    if (restricted && !access.isOwner) {
      return { kind: "forbidden", reason: tenant.status === "cancelled" ? "cancelled" : "suspended" } as const;
    }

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
    // Every page a support session opens is in the tenant's audit log (MODULES A AC5).
    if (grant) {
      await tx.auditLog.create({
        data: {
          tenantId: tenant.id,
          actorType: "support",
          actorUserId: input.userId,
          actorMembershipId: membership.id,
          action: "support.view",
          entityType: "support_access_grant",
          entityId: grant.id,
          changes: { path: input.path?.slice(0, 300) ?? null },
          ip: input.ip,
          userAgent: input.userAgent?.slice(0, 500) ?? null,
          requestId: input.requestId,
        },
      });
    }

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
      supportGrant: grant,
      access,
      entitlements,
      restricted,
      ip: input.ip,
      userAgent: input.userAgent,
      requestId: input.requestId,
      now,
    };
    return { kind: "ok", ctx } as const;
  });
}

/** What an employee who has left keeps (MODULES L): payslips and settlement documents. */
const EXITED_ALLOWED: ReadonlySet<PermissionCode> = new Set(["self.payslip.view"]);

/**
 * An exited employee's self-service (MODULES L): payslips and settlement documents for the
 * company's `exitedAccessDays` after the exit date (preset 90), then nothing. Null: not exited.
 */
export async function exitedAccess(
  tx: Tx,
  tenantId: string,
  employeeId: string,
  now: Date,
): Promise<"documents" | "none" | null> {
  const employee = await tx.employee.findFirst({
    where: { tenantId, id: employeeId },
    select: { status: true, deletedAt: true },
  });
  if (!employee || employee.deletedAt || employee.status !== "exited") return null;
  const [period, record] = await Promise.all([
    tx.employmentPeriod.findFirst({
      where: { tenantId, employeeId },
      orderBy: { hireDate: "desc" },
      select: { exitDate: true },
    }),
    tx.employmentRecord.findFirst({
      where: { tenantId, employeeId },
      orderBy: { effectiveFrom: "desc" },
      select: { companyId: true },
    }),
  ]);
  if (!period?.exitDate || !record) return "none";
  const exitDate = period.exitDate.toISOString().slice(0, 10);
  const settings = await payrollSettingsOn(tx, tenantId, record.companyId, exitDate);
  const today = localDate(now, "Asia/Riyadh");
  return today <= addDays(exitDate, settings.exitedAccessDays) ? "documents" : "none";
}

export function limitExited(access: Access, limit: "documents" | "none" | null): Access {
  if (limit === null) return access;
  return {
    ...access,
    grants: access.grants.map((g) => ({
      scope: g.scope,
      permissions: new Set(limit === "documents" ? [...g.permissions].filter((c) => EXITED_ALLOWED.has(c)) : []),
    })),
  };
}

/** core plus the plan's features (with overrides). No subscription row: core only. */
export function enabledModulesOf(entitlements: Entitlements | null): ModuleCode[] {
  return ["core", ...(entitlements ? [...entitlements.features] : [])];
}

/**
 * The member's effective access (PERMISSIONS §1–2). The owner role holds every permission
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

/**
 * The DAL's permission gate (ARCHITECTURE §8.1 step 2). A module outside the plan:
 * FEATURE_DISABLED, even for owners and even when called directly (MODULES A AC3). Without
 * the permission: FORBIDDEN. With it, but the target outside the member's scope: NOT_FOUND,
 * so the record's existence isn't revealed (PERMISSIONS §2).
 */
export function requirePermission(ctx: TenantContext, code: PermissionCode, target?: Target): void {
  if (ctx.restricted && !RESTRICTED_ALLOWED.has(code)) throw new DomainError("TENANT_SUSPENDED");
  if (!moduleEnabled(ctx.access, code)) throw new DomainError("FEATURE_DISABLED");
  if (!hasPermission(ctx.access, code)) throw new DomainError("FORBIDDEN");
  if (target && !can(ctx.access, code, target)) throw new DomainError("NOT_FOUND");
}

/** For module routes and API endpoints (MODULES A AC3): a feature outside the plan is refused. */
export function requireFeature(ctx: TenantContext, feature: FeatureCode): void {
  if (!ctx.access.enabledModules.has(feature)) throw new DomainError("FEATURE_DISABLED");
}

/** For navigation and buttons: actions the member can't take aren't rendered (DESIGN_SYSTEM §7.4). */
export function allows(ctx: TenantContext, code: PermissionCode): boolean {
  if (ctx.restricted && !RESTRICTED_ALLOWED.has(code)) return false;
  return hasPermission(ctx.access, code);
}

/** allows, and the code's module is in the plan: for navigation and page sections of plan modules. */
export function usable(ctx: TenantContext, code: PermissionCode): boolean {
  return allows(ctx, code) && moduleEnabled(ctx.access, code);
}

/** Runs `fn` in the context's tenant transaction (RLS on, as the member's user). */
export function inTenant<T>(db: DbClient, ctx: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withTenant(db, { tenantId: ctx.tenantId, userId: ctx.userId }, fn);
}
