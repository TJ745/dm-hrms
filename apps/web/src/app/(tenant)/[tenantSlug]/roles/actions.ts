"use server";

import "server-only";
import { cloneRoleInput, saveRoleInput } from "@dmhr/validation";
import { redirect } from "next/navigation";
import { cloneRole, saveRole } from "@/server/dal/roles";
import { appDb } from "@/server/db";
import type { ActionResult } from "@/server/result";
import { tenantAction } from "@/server/tenant-action";

/** Create or edit a role. Edits carry the version they started from (optimistic concurrency). */
export async function saveRoleAction(
  slug: string,
  _prev: unknown,
  fd: FormData,
): Promise<ActionResult<{ roleId: string }>> {
  const roleId = fd.get("roleId");
  const version = fd.get("expectedVersion");
  const input = {
    ...(typeof roleId === "string" && roleId ? { roleId } : {}),
    ...(typeof version === "string" && version ? { expectedVersion: Number(version) } : {}),
    nameAr: fd.get("nameAr"),
    nameEn: fd.get("nameEn"),
    description: fd.get("description"),
    permissions: fd.getAll("permission"),
  };
  const result = await tenantAction(slug, saveRoleInput, input, (ctx, d) => saveRole(appDb(), ctx, d), "/roles");
  if (result.ok && !input.roleId) redirect(`/${slug}/roles/${result.data.roleId}`);
  return result;
}

export async function cloneRoleAction(slug: string, roleId: string, _prev: unknown, fd: FormData) {
  const result = await tenantAction(
    slug,
    cloneRoleInput,
    { roleId, nameAr: fd.get("nameAr"), nameEn: fd.get("nameEn") },
    (ctx, d) => cloneRole(appDb(), ctx, d),
    "/roles",
  );
  if (result.ok) redirect(`/${slug}/roles/${result.data.roleId}`);
  return result;
}
