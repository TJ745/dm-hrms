"use server";

import "server-only";
import { supportDecisionInput, supportGrantIdInput } from "@dmhr/validation";
import { decideSupportGrant, revokeSupportGrant } from "@/server/dal/support";
import { appDb } from "@/server/db";
import { tenantAction } from "@/server/tenant-action";

// Support access (MODULES A, PERMISSIONS §6): the account owner decides; the DAL checks it.

export async function decideSupportAction(slug: string, grantId: string, approve: boolean, includeSensitive: boolean) {
  return tenantAction(
    slug,
    supportDecisionInput,
    { grantId, approve, includeSensitive },
    (ctx, d) => decideSupportGrant(appDb(), ctx, d),
    "/support-access",
  );
}

export async function revokeSupportAction(slug: string, grantId: string) {
  return tenantAction(
    slug,
    supportGrantIdInput,
    { grantId },
    (ctx, d) => revokeSupportGrant(appDb(), ctx, d.grantId),
    "/support-access",
  );
}
