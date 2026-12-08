import "server-only";
import type { z } from "zod";

/** Error codes (API_AND_SERVER_ACTIONS §2.4). */
export type ErrorCode =
  | "VALIDATION"
  | "UNAUTHENTICATED"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "FEATURE_DISABLED"
  | "LIMIT_REACHED"
  | "CONFLICT"
  | "BUSINESS_RULE"
  | "RATE_LIMITED"
  | "TENANT_SUSPENDED";

export type ActionError = {
  code: ErrorCode;
  /** i18n key, rendered in the user's language by the client. */
  messageKey: string;
  params?: Record<string, string | number>;
  fieldErrors?: Record<string, string[]>;
};

export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: ActionError };

const DEFAULT_KEYS: Record<ErrorCode, string> = {
  VALIDATION: "errors.validation.summary",
  UNAUTHENTICATED: "errors.unauthenticated",
  NOT_FOUND: "errors.notFound",
  FORBIDDEN: "errors.forbidden",
  FEATURE_DISABLED: "errors.featureDisabled",
  LIMIT_REACHED: "errors.limitReached",
  CONFLICT: "errors.conflict",
  BUSINESS_RULE: "errors.businessRule",
  RATE_LIMITED: "errors.rateLimited",
  TENANT_SUSPENDED: "errors.tenantSuspended",
};

/**
 * An expected outcome (API_AND_SERVER_ACTIONS §2.3): thrown inside the DAL so the transaction
 * rolls back, then returned to the client as an ActionResult. Anything else is unexpected.
 */
export class DomainError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly messageKey: string = DEFAULT_KEYS[code],
    readonly params?: Record<string, string | number>,
    readonly fieldErrors?: Record<string, string[]>,
  ) {
    super(`${code}: ${messageKey}`);
    this.name = "DomainError";
  }
}

export const ok = <T>(data: T): ActionResult<T> => ({ ok: true, data });

export function fail(
  code: ErrorCode,
  messageKey?: string,
  params?: Record<string, string | number>,
): ActionResult<never> {
  return { ok: false, error: { code, messageKey: messageKey ?? DEFAULT_KEYS[code], ...(params ? { params } : {}) } };
}

/** Zod issues → field errors of i18n keys. */
export function validationError(error: z.ZodError): ActionResult<never> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const field = issue.path.length > 0 ? issue.path.join(".") : "_form";
    const key = issue.message.startsWith("errors.") ? issue.message : "errors.validation.invalid";
    (fieldErrors[field] ??= []).push(key);
  }
  return { ok: false, error: { code: "VALIDATION", messageKey: DEFAULT_KEYS.VALIDATION, fieldErrors } };
}

export function toResult(error: unknown): ActionResult<never> {
  if (error instanceof DomainError) {
    return {
      ok: false,
      error: {
        code: error.code,
        messageKey: error.messageKey,
        ...(error.params ? { params: error.params } : {}),
        ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
      },
    };
  }
  throw error;
}

/** Parses input, runs the DAL call and maps domain errors to an ActionResult. */
export async function run<S extends z.ZodType, T>(
  schema: S,
  input: unknown,
  fn: (data: z.infer<S>) => Promise<T>,
): Promise<ActionResult<T>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  try {
    return ok(await fn(parsed.data));
  } catch (error) {
    return toResult(error);
  }
}

/** For route handlers: the HTTP status of an expected refusal. */
export function httpStatusOf(error: DomainError): number {
  switch (error.code) {
    case "UNAUTHENTICATED":
      return 401;
    case "FORBIDDEN":
    case "TENANT_SUSPENDED":
    case "FEATURE_DISABLED":
      return 403;
    case "RATE_LIMITED":
      return 429;
    case "VALIDATION":
    case "BUSINESS_RULE":
    case "LIMIT_REACHED":
      return 400;
    case "CONFLICT":
      return 409;
    default:
      return 404;
  }
}
