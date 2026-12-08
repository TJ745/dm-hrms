import { isPermissionCode, type PermissionCode } from "@dmhr/permissions";
import { z } from "zod";
import { V, checkbox, email, optionalText, uuid } from "./common";

/**
 * Where an assignment applies (PERMISSIONS §1). Companies, branches and departments arrive
 * in Phase 7; until then the DAL can't resolve them and answers NOT_FOUND, so only the
 * tenant scope can be granted.
 */
export const scopeInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("tenant") }),
  z.object({ type: z.literal("company"), companyId: uuid }),
  z.object({ type: z.literal("branch"), branchId: uuid }),
  z.object({ type: z.literal("department"), departmentId: uuid }),
]);
export type ScopeInput = z.infer<typeof scopeInput>;

export const roleGrantInput = z.object({
  roleId: uuid,
  scope: scopeInput,
  includeSensitive: z.boolean().default(false),
});
export type RoleGrantInput = z.infer<typeof roleGrantInput>;

/** `invitation.role_grants`, schema version 1. */
export const INVITATION_GRANTS_SCHEMA_VERSION = 1;
export const invitationRoleGrants = z.array(roleGrantInput).min(1, { error: V.required }).max(10);

export const inviteMemberInput = z.object({
  email,
  roleGrants: invitationRoleGrants,
});
export type InviteMemberInput = z.infer<typeof inviteMemberInput>;

export const invitationIdInput = z.object({ invitationId: uuid });
export const membershipIdInput = z.object({ membershipId: uuid });

const permissionCode = z
  .string()
  .refine((v): v is PermissionCode => isPermissionCode(v), { error: V.invalid })
  .transform((v) => v as PermissionCode);

const roleName = z.string({ error: V.required }).trim().min(2, { error: V.tooShort }).max(60, { error: V.tooLong });

/** Create (no roleId) or edit (roleId + expectedVersion) a custom or template-based role. */
export const saveRoleInput = z.object({
  roleId: uuid.optional(),
  expectedVersion: z.number().int().positive().optional(),
  nameAr: roleName,
  nameEn: roleName,
  description: optionalText(300),
  permissions: z.array(permissionCode).max(200),
});
export type SaveRoleInput = z.infer<typeof saveRoleInput>;

export const cloneRoleInput = z.object({ roleId: uuid, nameAr: roleName, nameEn: roleName });

export const assignRoleInput = z.object({
  membershipId: uuid,
  roleId: uuid,
  scope: scopeInput,
  includeSensitive: checkbox,
});
export type AssignRoleInput = z.infer<typeof assignRoleInput>;

export const removeRoleAssignmentInput = z.object({ assignmentId: uuid });

export const PAGE_SIZE = 25;
export const pageInput = z.coerce.number().int().min(1).max(10_000).catch(1);

export const auditLogFilter = z.object({
  page: pageInput,
  entityType: z
    .string()
    .trim()
    .max(60)
    .regex(/^[a-z_]*$/)
    .optional()
    .catch(undefined),
});
