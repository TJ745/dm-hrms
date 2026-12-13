import "server-only";
import { createHash } from "node:crypto";
import type { DbClient } from "@dmhr/database";
import { DomainError } from "./result";

export type RateRule = { windowSeconds: number; max: number };

/**
 * Application rate limits (ARCHITECTURE §16), stored in Postgres so they hold across
 * instances. Fixed windows; keys are hashed, so no email address or IP is stored in clear.
 */
export const RULES = {
  signInPerIp: { windowSeconds: 60, max: 10 },
  signInPerEmail: { windowSeconds: 900, max: 10 },
  signUpPerIp: { windowSeconds: 3600, max: 10 },
  codePerEmail: { windowSeconds: 600, max: 5 },
  codePerIp: { windowSeconds: 600, max: 20 },
  twoFactorPerIp: { windowSeconds: 300, max: 10 },
  invitePerMember: { windowSeconds: 3600, max: 50 },
  invitationLookupPerIp: { windowSeconds: 600, max: 30 },
  passwordChangePerUser: { windowSeconds: 900, max: 5 },
  workspacePerUser: { windowSeconds: 86_400, max: 5 },
  realtimeTicketPerUser: { windowSeconds: 60, max: 30 },
  mobileApiPerUser: { windowSeconds: 60, max: 120 },
  /** Room for a 10,000-employee tenant's morning punch burst (NFR 12.4) at two requests each. */
  mobileApiPerTenant: { windowSeconds: 60, max: 20_000 },
} as const satisfies Record<string, RateRule>;

export type RuleName = keyof typeof RULES;

function bucketKey(rule: RuleName, identifier: string): string {
  return createHash("sha256").update(`${rule}:${identifier.toLowerCase()}`).digest("hex");
}

/**
 * Counts one attempt and throws RATE_LIMITED once the window's limit is passed.
 * One statement, so concurrent attempts can't both slip under the limit.
 */
export async function consume(db: DbClient, rule: RuleName, identifier: string, now = new Date()): Promise<void> {
  const { windowSeconds, max } = RULES[rule];
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const key = bucketKey(rule, identifier);
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO rate_limit_bucket (key, window_start, count) VALUES (${key}, ${windowStart}, 1)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limit_bucket.window_start = EXCLUDED.window_start
                   THEN rate_limit_bucket.count + 1 ELSE 1 END,
      window_start = EXCLUDED.window_start
    RETURNING count`;
  const count = rows[0]?.count ?? 1;
  if (count > max) {
    const retryAfter = Math.max(1, Math.ceil((windowStart.getTime() + windowMs - now.getTime()) / 1000));
    throw new DomainError("RATE_LIMITED", "errors.rateLimited", { seconds: retryAfter });
  }
}
