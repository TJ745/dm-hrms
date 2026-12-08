import { z } from "zod";
import { V, email, otpCode, password, personName } from "./common";
import { tenantName, tenantSlug } from "./tenant";

/** Self-service signup (D33): the account and its workspace in one form. */
export const signUpInput = z.object({
  name: personName,
  email,
  password,
  workspaceName: tenantName,
  workspaceSlug: tenantSlug,
});
export type SignUpInput = z.infer<typeof signUpInput>;

export const signInInput = z.object({
  email,
  password: z.string({ error: V.required }).min(1, { error: V.required }).max(128, { error: V.passwordLong }),
});

export const verifyEmailInput = z.object({ email, code: otpCode });
export const resendCodeInput = z.object({ email });
export const requestPasswordResetInput = z.object({ email });

export const resetPasswordInput = z
  .object({ email, code: otpCode, password, confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], error: V.passwordMismatch });

export const changePasswordInput = z
  .object({
    currentPassword: z.string({ error: V.required }).min(1, { error: V.required }).max(128),
    password,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], error: V.passwordMismatch });

/** Second step of a sign-in with two-factor on: an authenticator code, an emailed code or a backup code. */
export const twoFactorInput = z.discriminatedUnion("method", [
  z.object({ method: z.literal("totp"), code: otpCode, trustDevice: z.boolean().default(false) }),
  z.object({ method: z.literal("email"), code: otpCode, trustDevice: z.boolean().default(false) }),
  z.object({
    method: z.literal("backup"),
    code: z.string({ error: V.required }).trim().min(6, { error: V.code }).max(32, { error: V.code }),
    trustDevice: z.boolean().default(false),
  }),
]);

export const passwordConfirmInput = z.object({
  password: z.string({ error: V.required }).min(1, { error: V.required }).max(128),
});

export const enableTotpVerifyInput = z.object({ code: otpCode });

export const DIGIT_PREFERENCES = ["latn", "arab"] as const;
export const preferencesInput = z.object({
  locale: z.enum(["ar", "en"], { error: V.invalid }),
  digitPreference: z.enum(DIGIT_PREFERENCES, { error: V.invalid }),
  showHijri: z.boolean(),
});
export type PreferencesInput = z.infer<typeof preferencesInput>;
