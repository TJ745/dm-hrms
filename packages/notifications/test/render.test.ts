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

  it("renders every billing email in both languages, with no placeholder left over", () => {
    const params = {
      tenantName: "Acme",
      days: "3",
      trialEndsAt: "2027-03-15T05:00:00.000Z",
      graceEndsAt: "2027-03-15T05:00:00.000Z",
      purgeAfter: "2027-03-15T05:00:00.000Z",
      number: "INV-000001",
      total: "345.00",
      requesterName: "Sara",
      reason: "Ticket 42",
      hours: "4",
      link: "https://app.example.com/acme/billing",
    };
    for (const template of [
      "trial_ending",
      "trial_ended",
      "payment_failed",
      "subscription_suspended",
      "subscription_cancelled",
      "invoice_issued",
      "credit_note_issued",
      "support_access_requested",
    ] as const) {
      for (const locale of ["ar", "en"] as const) {
        const m = renderEmail({ to: "e@example.com", locale, template, params });
        expect(m.subject).not.toMatch(/[{}]/);
        expect(m.text).not.toMatch(/[{}]/);
        expect(m.text).toContain("Acme");
      }
    }
    const trial = renderEmail({ to: "e@example.com", locale: "en", template: "trial_ending", params });
    expect(trial.text).toContain("15 Mar 2027, 08:00");
    expect(trial.text).toContain("https://app.example.com/acme/billing");
  });

  it("renders document and probation reminders in both languages, dates as dates", () => {
    const params = {
      title: "Iqama",
      categoryAr: "الإقامة",
      categoryEn: "Iqama",
      ownerAr: "سارة أحمد",
      ownerEn: "Sara Ahmed",
      employeeAr: "سارة أحمد",
      employeeEn: "Sara Ahmed",
      expiryDate: "2027-01-08",
      probationEndDate: "2027-01-08",
      days: "30",
      link: "https://app.example/acme/me/documents",
    };
    for (const template of ["document_expiring", "document_expired", "probation_ending"] as const) {
      const en = renderEmail({ to: "a@example.com", locale: "en", template, params });
      expect(en.text).toContain("8 Jan 2027");
      expect(en.text).toContain("Sara Ahmed");
      expect(en.text).not.toMatch(/\{\w+\}/);
      expect(en.text).toContain(params.link);
      const ar = renderEmail({ to: "a@example.com", locale: "ar", template, params });
      expect(ar.text).toContain("سارة أحمد");
      expect(ar.text).not.toContain("2027-01-08");
      expect(ar.text).not.toMatch(/\{\w+\}/);
      expect(ar.html).toContain('dir="rtl"');
    }
  });

  it("refuses unknown events instead of sending an empty notice", () => {
    expect(() =>
      renderEmail({ to: "d@example.com", locale: "en", template: "security_notice", params: { event: "nope" } }),
    ).toThrow(/unknown security event/);
  });
});
