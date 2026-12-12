"use server";

import "server-only";
import "@/server/dal/subjects";
import { profileChangeInput, uuid } from "@dmhr/validation";
import { z } from "zod";
import { requestProfileChange, withdrawProfileChange } from "@/server/dal/engagement/profile-changes";
import { appDb } from "@/server/db";
import { formObject } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// Profile change requests (Phase 13, D65): the employee asks, HR approves through the workflow.
// The employee comes from the session; the DAL checks everything again.

export async function requestProfileChangeAction(slug: string, input: unknown) {
  return tenantAction(slug, profileChangeInput, input, (ctx, d) => requestProfileChange(appDb(), ctx, d), "/me");
}

/** The contact details form (a plain form post). */
export async function requestContactChangeAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    profileChangeInput,
    { ...formObject(fd), section: "contact" },
    (ctx, d) => requestProfileChange(appDb(), ctx, d),
    "/me",
  );
}

export async function withdrawProfileChangeAction(slug: string, eventId: string) {
  return tenantAction(
    slug,
    z.object({ eventId: uuid }),
    { eventId },
    (ctx, d) => withdrawProfileChange(appDb(), ctx, d.eventId),
    "/me",
  );
}
