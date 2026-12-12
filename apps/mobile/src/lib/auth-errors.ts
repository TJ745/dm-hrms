/** BetterAuth's answers → the web's messages (the same wording as the sign-in pages). */
export function authErrorKey(error: { status?: number; code?: string } | null, step: "password" | "code"): string {
  if (!error) return "errors.businessRule";
  if (error.status === 429) return "errors.rateLimited";
  if (error.status === 403 && step === "password") return "mobile.signIn.unverified";
  if (error.code === "INVALID_TWO_FACTOR_COOKIE") return "errors.auth.flowExpired";
  if (error.code === "OTP_EXPIRED") return "errors.auth.codeExpired";
  if (error.code === "TOO_MANY_ATTEMPTS") return "errors.auth.tooManyAttempts";
  if (error.status === 401 || error.status === 400) {
    return step === "password" ? "errors.auth.invalidCredentials" : "errors.auth.invalidCode";
  }
  if (error.status === undefined || error.status === 0) return "mobile.offline.title";
  return "errors.businessRule";
}
