import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../src";

describe("Argon2id password hashing", () => {
  it("produces an Argon2id hash with the configured parameters and a random salt", async () => {
    const a = await hashPassword("correct horse battery staple");
    const b = await hashPassword("correct horse battery staple");
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain("correct horse");
  });

  it("verifies the right password and rejects the wrong one", async () => {
    const stored = await hashPassword("كلمة-مرور-قوية-2026");
    expect(await verifyPassword({ hash: stored, password: "كلمة-مرور-قوية-2026" })).toBe(true);
    expect(await verifyPassword({ hash: stored, password: "كلمة-مرور-قوية-2027" })).toBe(false);
  });

  it("treats a malformed stored hash as a mismatch", async () => {
    expect(await verifyPassword({ hash: "not-a-hash", password: "x" })).toBe(false);
  });

  it("takes a measurable amount of work (logged for Phase 5 tuning)", async () => {
    const started = performance.now();
    await hashPassword("timing-sample");
    const ms = performance.now() - started;
    console.log(`argon2id hash took ${ms.toFixed(0)} ms on this machine`);
    expect(ms).toBeGreaterThan(5);
  });
});
