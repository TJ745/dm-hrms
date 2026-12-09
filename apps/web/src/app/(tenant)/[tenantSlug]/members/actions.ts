"use server";

import "server-only";
import {
  assignRoleInput,
  invitationIdInput,
  inviteMemberInput,
  membershipIdInput,
  removeRoleAssignmentInput,
} from "@dmhr/validation";
import { serverEnv } from "@/env";
import {
  assignRole,
  deactivateMember,
  inviteMember,
  reactivateMember,
  removeRoleAssignment,
  resendInvitation,
  revokeInvitation,
  revokeMemberSessions,
} from "@/server/dal/members";
import { appDb } from "@/server/db";
import { tenantAction } from "@/server/tenant-action";
import { parseScope } from "./scope-field";

// Users and roles (API_AND_SERVER_ACTIONS §4). Each action re-resolves the member's context
// from the session and the slug; the DAL checks permissions, scope and escalation.

/** The invite form posts one checkbox per role, plus "include sensitive" where the role allows it. */
export async function inviteMemberAction(slug: string, _prev: unknown, fd: FormData) {
  const roleIds = fd.getAll("roleId").filter((v): v is string => typeof v === "string");
  const input = {
    email: fd.get("email"),
    roleGrants: roleIds.map((roleId) => ({
      roleId,
      scope: parseScope(fd.get("scope")),
      includeSensitive: fd.get(`sensitive:${roleId}`) === "on",
    })),
  };
  const result = await tenantAction(
    slug,
    inviteMemberInput,
    input,
    (ctx, data) => inviteMember(appDb(), ctx, data, serverEnv().APP_URL),
    "/members",
  );
  if (!result.ok && result.error.fieldErrors?.roleGrants) {
    result.error.fieldErrors.roleId = result.error.fieldErrors.roleGrants;
  }
  return result;
}

export async function resendInvitationAction(slug: string, invitationId: string) {
  return tenantAction(
    slug,
    invitationIdInput,
    { invitationId },
    (ctx, d) => resendInvitation(appDb(), ctx, d.invitationId, serverEnv().APP_URL),
    "/members",
  );
}

export async function revokeInvitationAction(slug: string, invitationId: string) {
  return tenantAction(
    slug,
    invitationIdInput,
    { invitationId },
    (ctx, d) => revokeInvitation(appDb(), ctx, d.invitationId),
    "/members",
  );
}

export async function deactivateMemberAction(slug: string, membershipId: string) {
  return tenantAction(
    slug,
    membershipIdInput,
    { membershipId },
    (ctx, d) => deactivateMember(appDb(), ctx, d.membershipId),
    "/members",
  );
}

export async function reactivateMemberAction(slug: string, membershipId: string) {
  return tenantAction(
    slug,
    membershipIdInput,
    { membershipId },
    (ctx, d) => reactivateMember(appDb(), ctx, d.membershipId),
    "/members",
  );
}

export async function revokeMemberSessionsAction(slug: string, membershipId: string) {
  return tenantAction(
    slug,
    membershipIdInput,
    { membershipId },
    (ctx, d) => revokeMemberSessions(appDb(), ctx, d.membershipId),
    "/members",
  );
}

export async function assignRoleAction(slug: string, membershipId: string, _prev: unknown, fd: FormData) {
  const input = {
    membershipId,
    roleId: fd.get("roleId"),
    scope: parseScope(fd.get("scope")),
    includeSensitive: fd.get("includeSensitive"),
  };
  return tenantAction(slug, assignRoleInput, input, (ctx, d) => assignRole(appDb(), ctx, d), "/members");
}

export async function removeRoleAssignmentAction(slug: string, assignmentId: string) {
  return tenantAction(
    slug,
    removeRoleAssignmentInput,
    { assignmentId },
    (ctx, d) => removeRoleAssignment(appDb(), ctx, d.assignmentId),
    "/members",
  );
}
