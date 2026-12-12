import { describe, expect, it } from "vitest";
import {
  HR_REQUEST_PRESETS,
  VG,
  announcementCreateInput,
  bulkApproveInput,
  hrRequestAnswers,
  hrRequestFormSchema,
  matchesAudience,
  profileChangeInput,
  riyadhDateTime,
  teamReportQuery,
} from "../src";

// Phase 13 (MODULES M, N; D65–D68): the rules shared by the app and the worker.

describe("announcement audience", () => {
  const member = {
    roleIds: ["r-manager"],
    position: { companyId: "c1", branchId: "b1", departmentPath: ["d-child", "d-parent"] },
  };
  it("matches everyone, roles, and positions including parent departments", () => {
    expect(matchesAudience({ kind: "tenant" }, member)).toBe(true);
    expect(matchesAudience({ kind: "role", ids: ["r-manager"] }, member)).toBe(true);
    expect(matchesAudience({ kind: "role", ids: ["r-hr"] }, member)).toBe(false);
    expect(matchesAudience({ kind: "company", ids: ["c1"] }, member)).toBe(true);
    expect(matchesAudience({ kind: "branch", ids: ["b2"] }, member)).toBe(false);
    expect(matchesAudience({ kind: "department", ids: ["d-parent"] }, member)).toBe(true);
  });
  it("reaches members without an employee only by role or everyone", () => {
    const unlinked = { roleIds: ["r-hr"], position: null };
    expect(matchesAudience({ kind: "company", ids: ["c1"] }, unlinked)).toBe(false);
    expect(matchesAudience({ kind: "role", ids: ["r-hr"] }, unlinked)).toBe(true);
  });
  it("reads datetime-local values as Riyadh time and needs an audience", () => {
    expect(riyadhDateTime.parse("2026-12-12T09:30").toISOString()).toBe("2026-12-12T06:30:00.000Z");
    expect(riyadhDateTime.safeParse("2026-12-12").success).toBe(false);
    const base = { titleAr: "ع", titleEn: "T", bodyAr: "ن", bodyEn: "B", publishAt: "2026-12-12T09:00" };
    const none = announcementCreateInput.safeParse({ ...base, audienceKind: "company" });
    expect(none.error?.issues.map((i) => i.message)).toContain(VG.audience);
    const backwards = announcementCreateInput.safeParse({
      ...base,
      audienceKind: "tenant",
      expiresAt: "2026-12-11T09:00",
    });
    expect(backwards.success).toBe(false);
  });
});

describe("HR request forms (D66)", () => {
  it("keeps the presets valid", () => {
    for (const p of HR_REQUEST_PRESETS) expect(hrRequestFormSchema.safeParse(p.formSchema).success).toBe(true);
  });
  it("checks answers by kind", () => {
    const schema = hrRequestFormSchema.parse({
      fields: [
        { key: "to", kind: "text", labelAr: "إلى", labelEn: "To", required: true },
        { key: "on", kind: "date", labelAr: "في", labelEn: "On" },
        { key: "n", kind: "number", labelAr: "عدد", labelEn: "N" },
        {
          key: "lang",
          kind: "select",
          labelAr: "اللغة",
          labelEn: "Language",
          options: [{ value: "ar", labelAr: "ع", labelEn: "Arabic" }],
        },
      ],
    });
    const answers = hrRequestAnswers(schema);
    expect(answers.parse({ to: "Bank", on: "", n: "", lang: "" })).toEqual({
      to: "Bank",
      on: null,
      n: null,
      lang: null,
    });
    expect(answers.safeParse({ on: "2026-01-01" }).success).toBe(false);
    expect(answers.safeParse({ to: "x", n: "1e5" }).success).toBe(false);
    expect(answers.safeParse({ to: "x", lang: "fr" }).success).toBe(false);
  });
  it("refuses a list without options and duplicate keys", () => {
    const field = { kind: "text", labelAr: "أ", labelEn: "A" };
    expect(
      hrRequestFormSchema.safeParse({
        fields: [
          { ...field, key: "a" },
          { ...field, key: "a" },
        ],
      }).success,
    ).toBe(false);
    expect(hrRequestFormSchema.safeParse({ fields: [{ ...field, key: "a", kind: "select" }] }).success).toBe(false);
  });
});

describe("profile changes (D65), bulk approval (D67) and team reports (D68)", () => {
  it("accepts only the sections employees may change", () => {
    expect(profileChangeInput.safeParse({ section: "contact", address: {} }).success).toBe(true);
    expect(profileChangeInput.safeParse({ section: "bank", iban: "SA00" }).success).toBe(false);
    const tooMany = Array.from({ length: 6 }, () => ({ name: "A", relationship: "B", phone: "+966501234567" }));
    expect(profileChangeInput.safeParse({ section: "emergency_contacts", contacts: tooMany }).success).toBe(false);
  });
  it("limits a bulk approval and a report range", () => {
    expect(bulkApproveInput.safeParse({ taskIds: [] }).success).toBe(false);
    expect(teamReportQuery.safeParse({ from: "2026-01-01", to: "2026-03-31" }).success).toBe(true);
    expect(teamReportQuery.safeParse({ from: "2026-01-01", to: "2026-04-05" }).error?.issues[0]?.message).toBe(
      VG.range,
    );
    expect(teamReportQuery.safeParse({ from: "2026-02-01", to: "2026-01-01" }).success).toBe(false);
  });
});

describe("delegation and preferences (Phase 14)", () => {
  it("a delegation needs an order of dates within a year", async () => {
    const { delegationInput, notificationPreferenceInput } = await import("../src");
    const base = {
      toMembershipId: "0190f5e2-0000-7000-8000-000000000001",
      startDate: "2027-01-01",
      endDate: "2027-01-10",
    };
    expect(delegationInput.safeParse(base).success).toBe(true);
    expect(delegationInput.parse({ ...base, subjectTypes: "leave_request" }).subjectTypes).toEqual(["leave_request"]);
    expect(delegationInput.safeParse({ ...base, endDate: "2026-12-31" }).success).toBe(false);
    expect(delegationInput.safeParse({ ...base, endDate: "2028-01-05" }).success).toBe(false);
    expect(notificationPreferenceInput.parse({ category: "approvals", channel: "push", enabled: false }).enabled).toBe(
      false,
    );
    expect(
      notificationPreferenceInput.safeParse({ category: "approvals", channel: "sms", enabled: true }).success,
    ).toBe(false);
  });
});
