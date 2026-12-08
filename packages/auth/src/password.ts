import { hash, verify } from "@node-rs/argon2";

/**
 * Argon2id parameters (ARCHITECTURE §7.1): m = 64 MiB, t = 3, p = 1, RFC 9106's second
 * recommended setting, above the OWASP baseline (m = 19 MiB, t = 2).
 * Phase 5 benchmark: about 111 ms per hash on one core of an Intel i7-7700HQ, inside the
 * 100–250 ms target (the baseline took 22 ms). Re-measure on the production hosts (Phase 18).
 * Changing them doesn't break existing hashes: each hash records its own parameters.
 * Memory per hash is 64 MiB, so the sign-in rate limits also bound memory use.
 */
export const ARGON2_PARAMS = {
  algorithm: 2, // Algorithm.Argon2id (a const enum, so written as its value)
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 1,
} as const;

/** Passwords are never stored in plaintext: only this hash (PRD, master prompt). */
export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_PARAMS);
}

/** Constant-time verification. A malformed hash counts as a mismatch, never an error to the caller. */
export async function verifyPassword({ hash: stored, password }: { hash: string; password: string }): Promise<boolean> {
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}
