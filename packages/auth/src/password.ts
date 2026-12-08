import { hash, verify } from "@node-rs/argon2";

/**
 * Argon2id parameters: OWASP baseline m = 19 MiB, t = 2, p = 1 (ARCHITECTURE §7).
 * Tuned in Phase 5 so one hash takes about 100–250 ms on production hardware.
 * Changing them doesn't break existing hashes: each hash records its own parameters.
 */
export const ARGON2_PARAMS = {
  algorithm: 2, // Algorithm.Argon2id (a const enum, so written as its value)
  memoryCost: 19_456,
  timeCost: 2,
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
