"use server";

import "server-only";
import { createWorkspaceInput } from "@dmhr/validation";
import { redirect } from "next/navigation";
import { acceptInvitation } from "@/server/dal/members";
import { createWorkspace } from "@/server/dal/tenants";
import { appDb } from "@/server/db";
import { consume } from "@/server/rate-limit";
import { type ActionResult, DomainError, fail, toResult, validationError } from "@/server/result";
import { getSession, requestMeta } from "@/server/session";

/**
 * Another workspace for a signed-in user (PRD §3.2). A session means the address is verified,
 * so the trial starts at once.
 */
export async function createAnotherWorkspace(_prev: unknown, fd: FormData): Promise<ActionResult<null>> {
  const session = await getSession();
  if (!session) return fail("UNAUTHENTICATED");
  const parsed = createWorkspaceInput.safeParse(Object.fromEntries(fd.entries()));
  if (!parsed.success) return validationError(parsed.error);
  let slug: string;
  try {
    await consume(appDb(), "workspacePerUser", session.user.id);
    ({ slug } = await createWorkspace(appDb(), {
      userId: session.user.id,
      name: parsed.data.workspaceName,
      slug: parsed.data.workspaceSlug,
      verified: session.user.emailVerified,
      meta: await requestMeta(),
    }));
  } catch (error) {
    if (error instanceof DomainError) return toResult(error);
    throw error;
  }
  redirect(`/${slug}`);
}

/** Accepts an invitation for the signed-in account (MODULES D). */
export async function acceptInvite(_prev: unknown, fd: FormData): Promise<ActionResult<null>> {
  const session = await getSession();
  if (!session) return fail("UNAUTHENTICATED");
  const token = fd.get("token");
  if (typeof token !== "string" || token.length > 100) return fail("NOT_FOUND", "errors.invitations.invalid");
  let slug: string;
  try {
    ({ slug } = await acceptInvitation(appDb(), {
      token,
      user: { id: session.user.id, email: session.user.email },
      meta: await requestMeta(),
    }));
  } catch (error) {
    if (error instanceof DomainError) return toResult(error);
    throw error;
  }
  redirect(`/${slug}`);
}
