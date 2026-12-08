"use server";

import "server-only";
import { authErrorCode, authErrorStatus } from "@dmhr/auth";
import {
  changePasswordInput,
  enableTotpVerifyInput,
  passwordConfirmInput,
  preferencesInput,
  uuid,
} from "@dmhr/validation";
import { revalidatePath } from "next/cache";
import { renderSVG } from "uqr";
import { auth } from "@/server/auth";
import { revokeMyOtherSessions, revokeMySession, updatePreferences } from "@/server/dal/account";
import { appDb } from "@/server/db";
import { consume } from "@/server/rate-limit";
import { type ActionResult, DomainError, fail, ok, toResult, validationError } from "@/server/result";
import { authHeaders, getSession } from "@/server/session";

// The signed-in user's own account (API_AND_SERVER_ACTIONS §4 "Account"). No tenant involved.

type Session = NonNullable<Awaited<ReturnType<typeof getSession>>>;

async function withSession<T>(fn: (s: Session) => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  const session = await getSession();
  if (!session) return fail("UNAUTHENTICATED");
  try {
    const result = await fn(session);
    revalidatePath("/account");
    return result;
  } catch (error) {
    if (error instanceof DomainError) return toResult(error);
    const status = authErrorStatus(error);
    if (status === null) throw error;
    if (status === "TOO_MANY_REQUESTS") return fail("RATE_LIMITED", "errors.rateLimitedShort");
    const code = authErrorCode(error);
    if (code === "INVALID_PASSWORD") {
      return {
        ok: false,
        error: {
          code: "VALIDATION",
          messageKey: "errors.validation.summary",
          fieldErrors: { currentPassword: ["errors.auth.wrongPassword"], password: ["errors.auth.wrongPassword"] },
        },
      };
    }
    if (code === "INVALID_CODE" || code === "INVALID_TWO_FACTOR_AUTHENTICATION") {
      return {
        ok: false,
        error: {
          code: "VALIDATION",
          messageKey: "errors.validation.summary",
          fieldErrors: { code: ["errors.auth.invalidCode"] },
        },
      };
    }
    throw error;
  }
}

export async function updatePreferencesAction(_prev: unknown, fd: FormData) {
  return withSession(async (s) => {
    const parsed = preferencesInput.safeParse({
      locale: fd.get("locale"),
      digitPreference: fd.get("digitPreference"),
      showHijri: fd.get("showHijri") === "on",
    });
    if (!parsed.success) return validationError(parsed.error);
    await updatePreferences(appDb(), s.user.id, parsed.data);
    return ok(null);
  });
}

/** Changing the password ends the user's other sessions (ARCHITECTURE §7.2). */
export async function changePasswordAction(_prev: unknown, fd: FormData) {
  return withSession(async (s) => {
    const parsed = changePasswordInput.safeParse(Object.fromEntries(fd.entries()));
    if (!parsed.success) return validationError(parsed.error);
    await consume(appDb(), "passwordChangePerUser", s.user.id);
    await auth().api.changePassword({
      body: {
        currentPassword: parsed.data.currentPassword,
        newPassword: parsed.data.password,
        revokeOtherSessions: true,
      },
      headers: await authHeaders(),
    });
    return ok(null);
  });
}

/** Step 1 of turning on two-factor: confirm the password, get the authenticator secret and backup codes. */
export async function startTwoFactorAction(_prev: unknown, fd: FormData) {
  return withSession<{ qrSvg: string; secret: string; backupCodes: string[] }>(async (s) => {
    const parsed = passwordConfirmInput.safeParse({ password: fd.get("password") });
    if (!parsed.success) return validationError(parsed.error);
    await consume(appDb(), "passwordChangePerUser", s.user.id);
    const res = await auth().api.enableTwoFactor({
      body: { password: parsed.data.password },
      headers: await authHeaders(),
    });
    // TOTP is the configured method; "otp"-only enrolment is not offered.
    if (res.method !== "totp") throw new Error("two-factor enrolment did not return a TOTP secret");
    const secret = new URL(res.totpURI).searchParams.get("secret") ?? "";
    // The QR code is drawn here, so the secret never goes to a third-party service.
    return ok({ qrSvg: renderSVG(res.totpURI, { border: 2 }), secret, backupCodes: res.backupCodes });
  });
}

/** Step 2: the first authenticator code proves the app is set up; then two-factor is on. */
export async function confirmTwoFactorAction(_prev: unknown, fd: FormData) {
  return withSession(async () => {
    const parsed = enableTotpVerifyInput.safeParse({ code: fd.get("code") });
    if (!parsed.success) return validationError(parsed.error);
    await auth().api.verifyTOTP({ body: { code: parsed.data.code }, headers: await authHeaders() });
    return ok(null);
  });
}

export async function disableTwoFactorAction(_prev: unknown, fd: FormData) {
  return withSession(async (s) => {
    const parsed = passwordConfirmInput.safeParse({ password: fd.get("password") });
    if (!parsed.success) return validationError(parsed.error);
    await consume(appDb(), "passwordChangePerUser", s.user.id);
    await auth().api.disableTwoFactor({ body: { password: parsed.data.password }, headers: await authHeaders() });
    return ok(null);
  });
}

export async function revokeSessionAction(sessionId: string) {
  return withSession(async (s) => {
    const parsed = uuid.safeParse(sessionId);
    if (!parsed.success) return validationError(parsed.error);
    if (parsed.data === s.session.id) return fail("BUSINESS_RULE", "errors.account.currentSession");
    await revokeMySession(appDb(), s.user.id, parsed.data);
    return ok(null);
  });
}

export async function revokeOtherSessionsAction() {
  return withSession(async (s) => ok(await revokeMyOtherSessions(appDb(), s.user.id, s.session.id)));
}
