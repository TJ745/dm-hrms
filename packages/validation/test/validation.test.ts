import { describe, expect, it } from "vitest";
import {
  RESERVED_SLUGS,
  V,
  inviteMemberInput,
  resetPasswordInput,
  saveRoleInput,
  signUpInput,
  suggestSlug,
  tenantSlug,
} from "../src";

describe("tenant slug", () => {
  it.each(["sahm", "sahm-logistics", "a1b", "x".repeat(40)])("accepts %s", (s) => {
    expect(tenantSlug.safeParse(s).success).toBe(true);
  });

  it.each(["ab", "-abc", "abc-", "a--b", "Ab c", "x".repeat(41), "شركة"])("rejects %s", (s) => {
    expect(tenantSlug.safeParse(s).success).toBe(false);
  });

  it("lower-cases and trims", () => {
    expect(tenantSlug.parse("  Sahm-Logistics ")).toBe("sahm-logistics");
  });

  it("blocks reserved words with their own message", () => {
    for (const s of ["login", "api", "platform", "admin", "select-tenant"]) {
      expect(RESERVED_SLUGS.has(s)).toBe(true);
      const r = tenantSlug.safeParse(s);
      expect(r.success).toBe(false);
      expect(r.error?.issues[0]?.message).toBe(V.slugReserved);
    }
  });

  it("suggests a slug from a Latin name and nothing from an Arabic one", () => {
    expect(suggestSlug("Sahm Logistics Co.")).toBe("sahm-logistics-co");
    expect(suggestSlug("Café  Riyadh")).toBe("cafe-riyadh");
    expect(suggestSlug("شركة سهم")).toBe("");
  });
});

describe("signup", () => {
  const base = {
    name: "Noura Al-Otaibi",
    email: " Noura@Example.com ",
    password: "Sahm-2026!",
    workspaceName: "Sahm Logistics",
    workspaceSlug: "sahm",
  };

  it("normalises the email", () => {
    expect(signUpInput.parse(base).email).toBe("noura@example.com");
  });

  it("rejects short passwords with an i18n key", () => {
    const r = signUpInput.safeParse({ ...base, password: "short" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe(V.passwordShort);
  });
});

describe("reset password", () => {
  it("requires matching passwords and a six-digit code", () => {
    const ok = { email: "a@b.co", code: "123456", password: "long-enough", confirmPassword: "long-enough" };
    expect(resetPasswordInput.safeParse(ok).success).toBe(true);
    expect(resetPasswordInput.safeParse({ ...ok, confirmPassword: "different!" }).success).toBe(false);
    expect(resetPasswordInput.safeParse({ ...ok, code: "12345" }).success).toBe(false);
  });
});

describe("roles and invitations", () => {
  const roleId = "0193b3c4-0000-7000-8000-000000000001";

  it("rejects unknown permission codes (PERMISSIONS §7.6)", () => {
    const r = saveRoleInput.safeParse({ nameAr: "دور", nameEn: "Role", permissions: ["employee.view", "made.up"] });
    expect(r.success).toBe(false);
  });

  it("accepts known codes", () => {
    const r = saveRoleInput.parse({ nameAr: "دور", nameEn: "Role", permissions: ["employee.view"] });
    expect(r.permissions).toEqual(["employee.view"]);
  });

  it("needs at least one role grant on an invitation", () => {
    expect(inviteMemberInput.safeParse({ email: "a@b.co", roleGrants: [] }).success).toBe(false);
    expect(
      inviteMemberInput.safeParse({ email: "a@b.co", roleGrants: [{ roleId, scope: { type: "tenant" } }] }).success,
    ).toBe(true);
  });
});
