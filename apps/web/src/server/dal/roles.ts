import "server-only";
import { type DbClient, Prisma } from "@dmhr/database";
import { PERMISSION_CODES, type PermissionCode, isPermissionCode, permissionDef, ungrantable } from "@dmhr/permissions";
import type { SaveRoleInput } from "@dmhr/validation";
import { audit } from "../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../context";
import { DomainError } from "../result";

export type RoleSummary = {
  id: string;
  nameAr: string;
  nameEn: string;
  description: string | null;
  templateCode: string | null;
  isOwnerRole: boolean;
  sensitiveOptIn: boolean;
  permissionCount: number;
  memberCount: number;
};

export type RoleDetail = RoleSummary & { permissions: PermissionCode[]; version: number };

const ROLE_READERS = ["role.manage", "role.assign", "user.invite", "user.view"] as const;

function requireRoleRead(ctx: TenantContext) {
  if (!ROLE_READERS.some((code) => allows(ctx, code))) requirePermission(ctx, "role.manage");
}

export async function listRoles(db: DbClient, ctx: TenantContext): Promise<RoleSummary[]> {
  requireRoleRead(ctx);
  const roles = await inTenant(db, ctx, (tx) =>
    tx.role.findMany({
      where: { tenantId: ctx.tenantId, active: true },
      orderBy: [{ isOwnerRole: "desc" }, { createdAt: "asc" }],
      select: {
        id: true,
        nameAr: true,
        nameEn: true,
        description: true,
        templateCode: true,
        isOwnerRole: true,
        sensitiveOptIn: true,
        _count: { select: { permissions: true, assignments: true } },
      },
    }),
  );
  return roles.map(({ _count, ...r }) => ({
    ...r,
    permissionCount: r.isOwnerRole ? PERMISSION_CODES.length : _count.permissions,
    memberCount: _count.assignments,
  }));
}

export async function getRole(db: DbClient, ctx: TenantContext, roleId: string): Promise<RoleDetail> {
  requireRoleRead(ctx);
  const role = await inTenant(db, ctx, (tx) =>
    tx.role.findFirst({
      where: { tenantId: ctx.tenantId, id: roleId, active: true },
      include: { permissions: { select: { permissionCode: true } }, _count: { select: { assignments: true } } },
    }),
  );
  if (!role) throw new DomainError("NOT_FOUND");
  const permissions = role.isOwnerRole
    ? [...PERMISSION_CODES]
    : role.permissions.map((p) => p.permissionCode).filter(isPermissionCode);
  return {
    id: role.id,
    nameAr: role.nameAr,
    nameEn: role.nameEn,
    description: role.description,
    templateCode: role.templateCode,
    isOwnerRole: role.isOwnerRole,
    sensitiveOptIn: role.sensitiveOptIn,
    permissionCount: permissions.length,
    memberCount: role._count.assignments,
    permissions,
    version: role.version,
  };
}

const NAME_TAKEN = (field: "nameEn" | "nameAr") =>
  new DomainError("VALIDATION", "errors.validation.summary", undefined, { [field]: ["errors.roles.nameTaken"] });

function mapUniqueError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    const target = JSON.stringify(error.meta ?? {});
    throw NAME_TAKEN(target.includes("name_ar") ? "nameAr" : "nameEn");
  }
  throw error;
}

/** No privilege escalation (PERMISSIONS §7.1): a role may only receive permissions the editor holds. */
function assertGrantable(ctx: TenantContext, codes: Iterable<PermissionCode>) {
  const missing = ungrantable(ctx.access, codes, { tenantWide: true });
  if (missing.length > 0) {
    throw new DomainError("FORBIDDEN", "errors.roles.escalation", { count: missing.length });
  }
}

/** Creates a custom role, or edits one (optimistic concurrency on `version`). */
export async function saveRole(db: DbClient, ctx: TenantContext, input: SaveRoleInput): Promise<{ roleId: string }> {
  requirePermission(ctx, "role.manage");
  const codes = [...new Set(input.permissions)];

  try {
    return await inTenant(db, ctx, async (tx) => {
      if (!input.roleId) {
        assertGrantable(ctx, codes);
        const role = await tx.role.create({
          data: {
            tenantId: ctx.tenantId,
            nameAr: input.nameAr,
            nameEn: input.nameEn,
            description: input.description ?? null,
            createdBy: ctx.userId,
            updatedBy: ctx.userId,
          },
        });
        if (codes.length > 0) {
          await tx.rolePermission.createMany({
            data: codes.map((permissionCode) => ({ tenantId: ctx.tenantId, roleId: role.id, permissionCode })),
          });
        }
        await audit(tx, ctx, {
          action: "role.create",
          entityType: "role",
          entityId: role.id,
          changes: { nameEn: [null, input.nameEn], nameAr: [null, input.nameAr], permissions: [[], codes] },
        });
        return { roleId: role.id };
      }

      const role = await tx.role.findFirst({
        where: { tenantId: ctx.tenantId, id: input.roleId, active: true },
        include: { permissions: { select: { permissionCode: true } } },
      });
      if (!role) throw new DomainError("NOT_FOUND");
      if (role.isOwnerRole) throw new DomainError("FORBIDDEN", "errors.roles.ownerRoleLocked");

      const before = role.permissions.map((p) => p.permissionCode).filter(isPermissionCode);
      const added = codes.filter((c) => !before.includes(c));
      const removed = before.filter((c) => !codes.includes(c));
      // Removing is never an escalation; adding is checked against the editor's own access.
      assertGrantable(ctx, added);

      const updated = await tx.role.updateMany({
        where: { tenantId: ctx.tenantId, id: role.id, version: input.expectedVersion ?? role.version },
        data: {
          nameAr: input.nameAr,
          nameEn: input.nameEn,
          description: input.description ?? null,
          updatedBy: ctx.userId,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw new DomainError("CONFLICT");

      if (removed.length > 0) {
        await tx.rolePermission.deleteMany({
          where: { tenantId: ctx.tenantId, roleId: role.id, permissionCode: { in: removed } },
        });
      }
      if (added.length > 0) {
        await tx.rolePermission.createMany({
          data: added.map((permissionCode) => ({ tenantId: ctx.tenantId, roleId: role.id, permissionCode })),
        });
      }

      const changes: Record<string, unknown> = {};
      if (role.nameEn !== input.nameEn) changes.nameEn = [role.nameEn, input.nameEn];
      if (role.nameAr !== input.nameAr) changes.nameAr = [role.nameAr, input.nameAr];
      if ((role.description ?? null) !== (input.description ?? null)) {
        changes.description = [role.description, input.description ?? null];
      }
      if (added.length > 0) changes.permissionsAdded = added;
      if (removed.length > 0) changes.permissionsRemoved = removed;
      await audit(tx, ctx, { action: "role.update", entityType: "role", entityId: role.id, changes });
      return { roleId: role.id };
    });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    mapUniqueError(error);
  }
}

/** Copies a role's permissions into a new custom role. The owner role can't be cloned. */
export async function cloneRole(
  db: DbClient,
  ctx: TenantContext,
  input: { roleId: string; nameAr: string; nameEn: string },
): Promise<{ roleId: string }> {
  requirePermission(ctx, "role.manage");
  const source = await getRole(db, ctx, input.roleId);
  if (source.isOwnerRole) throw new DomainError("FORBIDDEN", "errors.roles.ownerRoleLocked");
  const result = await saveRole(db, ctx, {
    nameAr: input.nameAr,
    nameEn: input.nameEn,
    description: source.description,
    permissions: source.permissions,
  });
  return result;
}

/** Permission codes grouped by module, for the role editor (MODULES D). */
export function permissionGroups(): { module: string; codes: { code: PermissionCode; sensitive: string | null }[] }[] {
  const groups = new Map<string, { code: PermissionCode; sensitive: string | null }[]>();
  for (const code of PERMISSION_CODES) {
    const def = permissionDef(code);
    const list = groups.get(def.module) ?? [];
    list.push({ code, sensitive: def.sensitive ?? null });
    groups.set(def.module, list);
  }
  return [...groups.entries()].map(([module, codes]) => ({ module, codes }));
}
