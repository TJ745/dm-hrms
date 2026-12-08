"use server";

import "server-only";
import { authErrorCode, authErrorStatus } from "@dmhr/auth";
import {
  requestPasswordResetInput,
  resendCodeInput,
  resetPasswordInput,
  signInInput,
  signUpInput,
  twoFactorInput,
  verifyEmailInput,
} from "@dmhr/validation";
import { redirect } from "next/navigation";
import { auth } from "@/server/auth";
import { createWorkspace, isSlugAvailable, userExists } from "@/server/dal/tenants";
import { appDb } from "@/server/db";
import { clearPendingEmail, getPending, getPendingEmail, safeNext, setPendingEmail } from "@/server/pending-email";
import { consume } from "@/server/rate-limit";
import { type ActionResult, DomainError, fail, run, toResult, validationError } from "@/server/result";
import { authHeaders, requestMeta } from "@/server/session";

// Sign-in, signup, verification, reset and two-factor (PRD §3.1, D31–D33). These call BetterAuth
// on the server, so our database rate limits apply to them as well as BetterAuth's own
// (ARCHITECTURE §7.1). Messages never reveal whether an address has an account.

const form = (fd: FormData) => Object.fromEntries(fd.entries());

async function ip(): Promise<string> {
  return (await requestMeta()).ip ?? "unknown";
}

/**
 * Maps the errors we expect (our own domain errors, and BetterAuth's) to results. Anything else
 * is unexpected and rethrown, so it is logged and shown with a request reference.
 */
function authFailure(error: unknown, codeKeys: Record<string, string> = {}): ActionResult<never> {
  if (error instanceof DomainError) return toResult(error);
  const status = authErrorStatus(error);
  if (status === null) throw error;
  if (status === "TOO_MANY_REQUESTS") return fail("RATE_LIMITED", "errors.rateLimitedShort");
  const code = authErrorCode(error);
  if (code && codeKeys[code]) return fail("VALIDATION", codeKeys[code]);
  if (codeKeys["*"]) return fail("VALIDATION", codeKeys["*"]);
  throw error;
}

const OTP_ERRORS = {
  INVALID_OTP: "errors.auth.invalidCode",
  OTP_EXPIRED: "errors.auth.codeExpired",
  TOO_MANY_ATTEMPTS: "errors.auth.tooManyAttempts",
  "*": "errors.auth.invalidCode",
};

/** Signup: the account, then its workspace (pending until the address is verified, D33). */
export async function signUp(_prev: unknown, fd: FormData): Promise<ActionResult<null>> {
  const parsed = signUpInput.safeParse(form(fd));
  if (!parsed.success) return validationError(parsed.error);
  const input = parsed.data;
  try {
    await consume(appDb(), "signUpPerIp", await ip());
    if (!(await isSlugAvailable(input.workspaceSlug))) {
      throw new DomainError("VALIDATION", "errors.validation.summary", undefined, {
        workspaceSlug: ["errors.validation.slugTaken"],
      });
    }
    const res = await auth().api.signUpEmail({
      body: { name: input.name, email: input.email, password: input.password },
      headers: await authHeaders(),
    });
    // A duplicate address gets a synthetic user back and its owner gets a notice instead.
    if (await userExists(appDb(), res.user.id)) {
      await createWorkspace(appDb(), {
        userId: res.user.id,
        name: input.workspaceName,
        slug: input.workspaceSlug,
        verified: false,
        meta: await requestMeta(),
      });
    }
  } catch (error) {
    return authFailure(error, {
      PASSWORD_TOO_SHORT: "errors.validation.passwordShort",
      PASSWORD_TOO_LONG: "errors.validation.passwordLong",
    });
  }
  await setPendingEmail("verify", input.email);
  redirect("/verify-email");
}

/**
 * Signup from an invitation link: the account only, no workspace of its own. After the address
 * is verified the user returns to the invitation to accept it.
 */
const invitedSignUpInput = signUpInput.omit({ workspaceName: true, workspaceSlug: true });

export async function signUpInvited(_prev: unknown, fd: FormData): Promise<ActionResult<null>> {
  const parsed = invitedSignUpInput.safeParse(form(fd));
  if (!parsed.success) return validationError(parsed.error);
  const input = parsed.data;
  const token = fd.get("invite");
  const next = typeof token === "string" && /^[A-Za-z0-9_-]{20,100}$/.test(token) ? `/invite/${token}` : null;
  try {
    await consume(appDb(), "signUpPerIp", await ip());
    await auth().api.signUpEmail({
      body: { name: input.name, email: input.email, password: input.password },
      headers: await authHeaders(),
    });
  } catch (error) {
    return authFailure(error, {
      PASSWORD_TOO_SHORT: "errors.validation.passwordShort",
      PASSWORD_TOO_LONG: "errors.validation.passwordLong",
    });
  }
  await setPendingEmail("verify", input.email, next);
  redirect("/verify-email");
}

/** Enter the emailed code. Verification signs the user in and starts the workspace trial. */
export async function verifyEmail(_prev: unknown, fd: FormData): Promise<ActionResult<null>> {
  const pending = await getPending("verify");
  if (!pending) return fail("VALIDATION", "errors.auth.flowExpired");
  const { email } = pending;
  const parsed = verifyEmailInput.safeParse({ email, code: fd.get("code") });
  if (!parsed.success) return validationError(parsed.error);
  try {
    await consume(appDb(), "codePerIp", await ip());
    await auth().api.verifyEmailOTP({ body: { email, otp: parsed.data.code }, headers: await authHeaders() });
  } catch (error) {
    if (error instanceof DomainError) return toResult(error);
    return authFailure(error, OTP_ERRORS);
  }
  await clearPendingEmail("verify");
  redirect(pending.next ?? "/select-tenant");
}

/** Sends a fresh verification code. Same answer whether or not the address has an account. */
export async function resendVerificationCode(_prev: unknown): Promise<ActionResult<null>> {
  const email = await getPendingEmail("verify");
  if (!email) return fail("VALIDATION", "errors.auth.flowExpired");
  return run(resendCodeInput, { email }, async ({ email }) => {
    await consume(appDb(), "codePerEmail", email);
    await consume(appDb(), "codePerIp", await ip());
    try {
      await auth().api.sendVerificationOTP({ body: { email, type: "email-verification" } });
    } catch (error) {
      if (authErrorStatus(error) === "TOO_MANY_REQUESTS")
        throw new DomainError("RATE_LIMITED", "errors.rateLimitedShort");
      if (authErrorStatus(error) === null) throw error;
    }
    return null;
  });
}

/**
 * Email and password. With two-factor on, BetterAuth answers with a challenge (and a short-lived
 * cookie) instead of a session. An unverified address gets a new code and the verify page.
 */
export async function signIn(_prev: unknown, fd: FormData): Promise<ActionResult<null>> {
  const parsed = signInInput.safeParse(form(fd));
  if (!parsed.success) return validationError(parsed.error);
  const { email, password } = parsed.data;
  const next = safeNext(fd.get("next"));
  let destination: string;
  try {
    await consume(appDb(), "signInPerIp", await ip());
    await consume(appDb(), "signInPerEmail", email);
    const res = await auth().api.signInEmail({ body: { email, password }, headers: await authHeaders() });
    destination =
      "twoFactorRedirect" in res && res.twoFactorRedirect ? `/two-factor?next=${encodeURIComponent(next)}` : next;
  } catch (error) {
    if (error instanceof DomainError) return toResult(error);
    const status = authErrorStatus(error);
    if (status === "FORBIDDEN") {
      // Correct password, unverified address: BetterAuth has just sent a new code.
      await setPendingEmail("verify", email);
      redirect("/verify-email");
    }
    if (status === "UNAUTHORIZED") return fail("UNAUTHENTICATED", "errors.auth.invalidCredentials");
    return authFailure(error);
  }
  redirect(destination);
}

/** Second step: authenticator code, emailed code or a backup code. */
export async function verifyTwoFactor(_prev: unknown, fd: FormData): Promise<ActionResult<null>> {
  const parsed = twoFactorInput.safeParse({ method: fd.get("method"), code: fd.get("code") });
  if (!parsed.success) return validationError(parsed.error);
  const next = safeNext(fd.get("next"));
  try {
    await consume(appDb(), "twoFactorPerIp", await ip());
    const h = await authHeaders();
    const { method, code } = parsed.data;
    if (method === "totp") await auth().api.verifyTOTP({ body: { code }, headers: h });
    else if (method === "email") await auth().api.verifyTwoFactorOTP({ body: { code }, headers: h });
    else await auth().api.verifyBackupCode({ body: { code }, headers: h });
  } catch (error) {
    if (error instanceof DomainError) return toResult(error);
    const status = authErrorStatus(error);
    if (status === "UNAUTHORIZED" && authErrorCode(error) === "INVALID_TWO_FACTOR_COOKIE") {
      return fail("UNAUTHENTICATED", "errors.auth.flowExpired");
    }
    return authFailure(error, OTP_ERRORS);
  }
  redirect(next);
}

/** Emails a sign-in code to the account waiting on the two-factor step. */
export async function sendTwoFactorEmail(_prev: unknown): Promise<ActionResult<null>> {
  try {
    await consume(appDb(), "codePerIp", await ip());
    await auth().api.sendTwoFactorOTP({ body: {}, headers: await authHeaders() });
    return { ok: true, data: null };
  } catch (error) {
    if (error instanceof DomainError) return toResult(error);
    if (authErrorStatus(error) === "UNAUTHORIZED") return fail("UNAUTHENTICATED", "errors.auth.flowExpired");
    return authFailure(error);
  }
}

/** Step 1 of reset: always the same answer, and a code only goes to real accounts. */
export async function requestPasswordReset(_prev: unknown, fd: FormData): Promise<ActionResult<null>> {
  const parsed = requestPasswordResetInput.safeParse(form(fd));
  if (!parsed.success) return validationError(parsed.error);
  const { email } = parsed.data;
  try {
    await consume(appDb(), "codePerEmail", email);
    await consume(appDb(), "codePerIp", await ip());
    await auth().api.requestPasswordResetEmailOTP({ body: { email } });
  } catch (error) {
    if (error instanceof DomainError) return toResult(error);
    return authFailure(error);
  }
  await setPendingEmail("reset", email);
  redirect("/reset-password?step=code");
}

/** Step 2 of reset: code plus the new password. Every session of the account ends. */
export async function resetPassword(_prev: unknown, fd: FormData): Promise<ActionResult<null>> {
  const email = await getPendingEmail("reset");
  if (!email) return fail("VALIDATION", "errors.auth.flowExpired");
  const parsed = resetPasswordInput.safeParse({ ...form(fd), email });
  if (!parsed.success) return validationError(parsed.error);
  try {
    await consume(appDb(), "codePerIp", await ip());
    await auth().api.resetPasswordEmailOTP({ body: { email, otp: parsed.data.code, password: parsed.data.password } });
  } catch (error) {
    if (error instanceof DomainError) return toResult(error);
    return authFailure(error, OTP_ERRORS);
  }
  await clearPendingEmail("reset");
  redirect("/login?reset=1");
}

/** Signs out of this browser only. */
export async function signOut(): Promise<void> {
  try {
    await auth().api.signOut({ headers: await authHeaders() });
  } catch (error) {
    if (authErrorStatus(error) === null) throw error;
  }
  redirect("/login");
}
