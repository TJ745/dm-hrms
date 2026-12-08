import { describe, expect, it } from "vitest";
import { renderEmail } from "../src";

describe("email templates", () => {
  it("renders the verification code in Arabic, right-to-left", () => {
    const m = renderEmail({ to: "a@example.com", locale: "ar", template: "verify_email", params: { code: "123456" } });
    expect(m.subject).toContain("123456");
    expect(m.text).toContain("123456");
    expect(m.html).toContain('dir="rtl"');
    expect(m.html).toContain('lang="ar"');
    expect(m.lang).toBe("ar");
  });

  it("renders invitations with escaped names and the link", () => {
    const m = renderEmail({
      to: "b@example.com",
      locale: "en",
      template: "invitation",
      params: {
        tenantName: "Acme <Arabia>",
        inviterName: "Noura",
        link: "https://app.example/invite/abc",
        expiresInDays: "7",
      },
    });
    expect(m.subject).toBe("Noura invited you to Acme <Arabia> on Dm HR");
    expect(m.html).toContain("Acme &lt;Arabia&gt;");
    expect(m.text).toContain("https://app.example/invite/abc");
    expect(m.text).toContain("7 days");
  });

  it("renders every security notice with its details", () => {
    for (const event of [
      "new_sign_in",
      "password_changed",
      "two_factor_enabled",
      "two_factor_disabled",
      "existing_account_signup",
    ]) {
      for (const locale of ["ar", "en"] as const) {
        const m = renderEmail({
          to: "c@example.com",
          locale,
          template: "security_notice",
          params: { event, ip: "203.0.113.5", userAgent: "Firefox", at: "2026-03-15T05:00:00.000Z" },
        });
        expect(m.text).toContain("203.0.113.5");
        expect(m.text).toContain("08:00");
      }
    }
  });

  it("refuses unknown events instead of sending an empty notice", () => {
    expect(() =>
      renderEmail({ to: "d@example.com", locale: "en", template: "security_notice", params: { event: "nope" } }),
    ).toThrow(/unknown security event/);
  });
});
