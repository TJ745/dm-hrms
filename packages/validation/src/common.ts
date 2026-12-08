import { z } from "zod";

/**
 * Error messages are i18n keys under `errors.validation` (packages/i18n). The web app turns
 * Zod issues into `fieldErrors` of keys (API_AND_SERVER_ACTIONS §2.3) and renders them in the
 * user's language.
 */
export const V = {
  required: "errors.validation.required",
  email: "errors.validation.email",
  tooShort: "errors.validation.tooShort",
  tooLong: "errors.validation.tooLong",
  passwordShort: "errors.validation.passwordShort",
  passwordLong: "errors.validation.passwordLong",
  passwordMismatch: "errors.validation.passwordMismatch",
  code: "errors.validation.code",
  slugFormat: "errors.validation.slugFormat",
  slugReserved: "errors.validation.slugReserved",
  invalid: "errors.validation.invalid",
} as const;

export const uuid = z.uuid({ error: V.invalid });

/** Emails are compared lower-cased everywhere (invitation CHECK, BetterAuth normalises too). */
export const email = z
  .string({ error: V.required })
  .trim()
  .min(1, { error: V.required })
  .max(254, { error: V.tooLong })
  .pipe(z.email({ error: V.email }))
  .transform((v) => v.toLowerCase());

/**
 * Password length limits: BetterAuth's defaults (8–128). Length is what matters most for
 * strength (NIST SP 800-63B); no composition rules.
 */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const password = z
  .string({ error: V.required })
  .min(PASSWORD_MIN, { error: V.passwordShort })
  .max(PASSWORD_MAX, { error: V.passwordLong });

/** One-time codes sent by email (D32): six digits. */
export const otpCode = z
  .string({ error: V.required })
  .trim()
  .regex(/^\d{6}$/, { error: V.code });

/** A person's display name, as typed (Arabic or Latin). */
export const personName = z
  .string({ error: V.required })
  .trim()
  .min(2, { error: V.tooShort })
  .max(100, { error: V.tooLong });

export function optionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max, { error: V.tooLong })
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();
}

/** Parses a checkbox from FormData: present ("on") means true. */
export const checkbox = z
  .union([z.literal("on"), z.literal("true"), z.literal("false"), z.boolean(), z.undefined(), z.null()])
  .transform((v) => v === true || v === "on" || v === "true");
