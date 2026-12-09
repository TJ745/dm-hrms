import "server-only";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import type { TenantContext } from "./context";
import { type ActionResult, DomainError, toResult, validationError } from "./result";
import { actionContext } from "./tenant-context";

/**
 * The body of every tenant Server Action (API_AND_SERVER_ACTIONS §2): validate the input,
 * re-resolve the member's context from the session and slug, run the DAL call, map expected
 * errors to a result, and refresh the pages under `revalidate`.
 */
export async function tenantAction<S extends z.ZodType, T>(
  slug: string,
  schema: S,
  input: unknown,
  fn: (ctx: TenantContext, data: z.infer<S>) => Promise<T>,
  /** A path under the tenant to refresh; "" refreshes every tenant page. */
  revalidate?: string,
): Promise<ActionResult<T>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  try {
    const ctx = await actionContext(slug);
    const data = await fn(ctx, parsed.data);
    if (revalidate !== undefined) revalidatePath(`/${slug}${revalidate}`, "layout");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof DomainError) return toResult(error);
    throw error;
  }
}
