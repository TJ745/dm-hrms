"use server";

import "server-only";
import { definitionActiveInput, definitionFormInput } from "@dmhr/validation";
import { redirect } from "next/navigation";
import { z } from "zod";
import { saveDefinitionInput } from "@/server/dal/workflow";
import { saveDesignedDefinition, setDefinitionActive } from "@/server/dal/workflow-designer";
import { appDb } from "@/server/db";
import { tenantAction } from "@/server/tenant-action";

// The workflow designer (Phase 14, MODULES O): `workflow.definition.manage`. Saving publishes a
// new version; requests already running keep the version they started with.

const PAGES = "/workflows";
const fields = (fd: FormData) => Object.fromEntries(fd.entries());

/** The form, then the engine's own definition schema on the parsed JSON (steps and condition). */
const definitionSchema = definitionFormInput.transform((d, ctx) => {
  const parsed = saveDefinitionInput.safeParse(d);
  if (parsed.success) return parsed.data;
  for (const issue of parsed.error.issues) ctx.addIssue({ code: "custom", message: issue.message, path: issue.path });
  return z.NEVER;
});

export async function saveDefinitionAction(slug: string, _prev: unknown, fd: FormData) {
  const result = await tenantAction(
    slug,
    definitionSchema,
    fields(fd),
    (ctx, d) => saveDesignedDefinition(appDb(), ctx, d),
    PAGES,
  );
  if (result.ok && !fd.get("definitionId")) redirect(`/${slug}/workflows/${result.data.definitionId}`);
  if (!result.ok && result.error.fieldErrors) {
    // A problem inside a step or a rule is shown once, under the steps or the conditions.
    const folded: Record<string, string[]> = {};
    for (const [field, keys] of Object.entries(result.error.fieldErrors)) {
      const top = field.startsWith("steps") ? "steps" : field.startsWith("condition") ? "condition" : field;
      folded[top] = [...new Set([...(folded[top] ?? []), ...keys])];
    }
    return { ...result, error: { ...result.error, fieldErrors: folded } };
  }
  return result;
}

export async function setDefinitionActiveAction(slug: string, definitionId: string, active: boolean) {
  return tenantAction(
    slug,
    definitionActiveInput,
    { definitionId, active },
    (ctx, d) => setDefinitionActive(appDb(), ctx, d),
    PAGES,
  );
}
