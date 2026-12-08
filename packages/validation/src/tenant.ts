import { z } from "zod";
import { V } from "./common";

/**
 * Slugs that would collide with top-level routes or look official (D4, DATABASE.md §3.3).
 * The database CHECK enforces the format; this list is enforced here and on every
 * slug change.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  // routes (ARCHITECTURE §5.1)
  "login",
  "signup",
  "logout",
  "verify-email",
  "forgot-password",
  "reset-password",
  "two-factor",
  "invite",
  "select-tenant",
  "create-workspace",
  "account",
  "platform",
  "kiosk",
  "test-gateway",
  "api",
  "auth",
  "_next",
  "static",
  "public",
  "assets",
  "health",
  // names that could mislead users
  "admin",
  "administrator",
  "app",
  "dmhr",
  "dm-hr",
  "help",
  "support",
  "status",
  "docs",
  "billing",
  "security",
  "settings",
  "system",
  "root",
  "www",
  "mail",
  "email",
  "test",
]);

/** Same pattern as the `tenant_slug_format_check` constraint: 3–40 characters. */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

export const tenantSlug = z
  .string({ error: V.required })
  .trim()
  .toLowerCase()
  .regex(SLUG_PATTERN, { error: V.slugFormat })
  .refine((s) => !s.includes("--"), { error: V.slugFormat })
  .refine((s) => !RESERVED_SLUGS.has(s), { error: V.slugReserved });

export const tenantName = z
  .string({ error: V.required })
  .trim()
  .min(2, { error: V.tooShort })
  .max(100, { error: V.tooLong });

/**
 * Suggests a slug from a workspace name. Arabic names have no Latin letters, so the
 * result can be empty: the form then asks the user to type one.
 */
export function suggestSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug.length >= 3 ? slug : "";
}

export const createWorkspaceInput = z.object({ workspaceName: tenantName, workspaceSlug: tenantSlug });
