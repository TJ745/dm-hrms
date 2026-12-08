import { isAPIError } from "better-auth/api";

/**
 * The HTTP status name of a BetterAuth API error ("UNAUTHORIZED", "FORBIDDEN",
 * "TOO_MANY_REQUESTS"...), or null for anything else. Server Actions map these to their own
 * error codes (API_AND_SERVER_ACTIONS §2.4) and rethrow everything unexpected.
 */
export function authErrorStatus(error: unknown): string | null {
  if (isAPIError(error)) return String(error.status);
  return null;
}

/** BetterAuth's error code ("INVALID_OTP", "OTP_EXPIRED", "TOO_MANY_ATTEMPTS"...), when present. */
export function authErrorCode(error: unknown): string | null {
  if (isAPIError(error)) {
    const code = (error.body as { code?: unknown } | undefined)?.code;
    return typeof code === "string" ? code : null;
  }
  return null;
}
