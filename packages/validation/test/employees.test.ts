import { describe, expect, it } from "vitest";
import {
  DOCUMENT_MAX_BYTES,
  VE,
  bankAccountInput,
  documentCategoryInput,
  documentUploadInput,
  exitInput,
  hireInput,
  identityInput,
} from "../src";

const ids = {
  companyId: "0190a6c4-0000-7000-8000-000000000001",
  branchId: "0190a6c4-0000-7000-8000-000000000002",
  departmentId: "0190a6c4-0000-7000-8000-000000000003",
  employeeId: "0190a6c4-0000-7000-8000-000000000004",
  categoryId: "0190a6c4-0000-7000-8000-000000000005",
  key: "0190a6c4-0000-7000-8000-000000000006",
};
const hire = {
  firstNameAr: "سارة",
  familyNameAr: "العتيبي",
  firstNameEn: "Sara",
  familyNameEn: "Alotaibi",
  gender: "female",
  nationality: "sa",
  address: {},
  companyId: ids.companyId,
  branchId: ids.branchId,
  departmentId: ids.departmentId,
  hireDate: "2026-01-01",
};
const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message) ?? [];

describe("hire", () => {
  it("applies the Saudi defaults and turns empty fields into null", () => {
    const v = hireInput.parse({ ...hire, teamId: "", mobile: "05 0123 4567" });
    expect(v).toMatchObject({
      nationality: "SA",
      teamId: null,
      mobile: "0501234567",
      contractType: "open_ended",
      probationDays: 90,
      noticeDaysEmployee: 30,
      noticeDaysEmployer: 60,
      employmentType: "full_time",
    });
  });
  it("needs an end date for a fixed-term contract and caps probation at 180 days", () => {
    expect(messages(hireInput.safeParse({ ...hire, contractType: "fixed_term" }))).toContain(VE.endDateRequired);
    expect(hireInput.safeParse({ ...hire, probationDays: 181 }).success).toBe(false);
  });
  it("checks the national ID check digit and converts a Hijri expiry", () => {
    expect(
      messages(hireInput.safeParse({ ...hire, identityType: "national_id", identityNumber: "1000000007" })),
    ).toContain(VE.nationalId);
    const v = hireInput.parse({
      ...hire,
      identityType: "iqama",
      identityNumber: "2000000006",
      expiryHijri: "1448-01-01",
    });
    expect(v.expiryHijri).toBe("1448-01-01");
    expect(v.expiryDate).toMatch(/^2026-/);
  });
});

describe("identity and bank", () => {
  it("rejects a Hijri day that doesn't exist", () => {
    const r = identityInput.safeParse({
      employeeId: ids.employeeId,
      identityType: "passport",
      identityNumber: "a1234567",
      expiryHijri: "1448-13-01",
    });
    expect(messages(r)).toContain(VE.hijriDate);
  });
  it("upper-cases passport numbers", () => {
    const v = identityInput.parse({ employeeId: ids.employeeId, identityType: "passport", identityNumber: "a1234567" });
    expect(v.identityNumber).toBe("A1234567");
  });
  it("normalises and checks the IBAN", () => {
    const base = { employeeId: ids.employeeId, bankName: "Bank", accountHolder: "Sara", effectiveFrom: "2026-01-01" };
    expect(bankAccountInput.parse({ ...base, iban: "sa03 8000 0000 6080 1016 7519" }).iban).toBe(
      "SA0380000000608010167519",
    );
    expect(messages(bankAccountInput.safeParse({ ...base, iban: "SA04 8000 0000 6080 1016 7519" }))).toContain(VE.iban);
  });
});

describe("exit", () => {
  const exit = {
    employeeId: ids.employeeId,
    kind: "resignation",
    noticeGivenOn: "2026-05-01",
    lastWorkingDay: "2026-05-30",
    exitDate: "2026-05-31",
    exitType: "resignation",
    reason: "Moving abroad",
    idempotencyKey: ids.key,
  };
  it("accepts a consistent resignation and rejects mismatched types or dates", () => {
    expect(exitInput.safeParse(exit).success).toBe(true);
    expect(exitInput.safeParse({ ...exit, exitType: "termination" }).success).toBe(false);
    expect(exitInput.safeParse({ ...exit, kind: "termination", exitType: "resignation" }).success).toBe(false);
    expect(exitInput.safeParse({ ...exit, lastWorkingDay: "2026-06-01" }).success).toBe(false);
    expect(exitInput.safeParse({ ...exit, reason: "" }).success).toBe(false);
  });
});

describe("documents (D47)", () => {
  const base = {
    mode: "new",
    ownerType: "employee",
    employeeId: ids.employeeId,
    categoryId: ids.categoryId,
    title: "Iqama",
    fileName: "iqama.pdf",
    contentType: "application/pdf",
    size: 1000,
  };
  it("allows PDF, JPG and PNG up to 20 MB only", () => {
    expect(documentUploadInput.safeParse(base).success).toBe(true);
    expect(messages(documentUploadInput.safeParse({ ...base, contentType: "image/webp" }))).toContain(VE.documentType);
    expect(messages(documentUploadInput.safeParse({ ...base, size: DOCUMENT_MAX_BYTES + 1 }))).toContain(
      VE.documentSize,
    );
  });
  it("needs the owner", () => {
    expect(documentUploadInput.safeParse({ ...base, employeeId: "" }).success).toBe(false);
  });
  it("parses reminder offsets typed as a list", () => {
    const v = documentCategoryInput.parse({
      code: "Work_Permit",
      nameAr: "تصريح",
      nameEn: "Permit",
      reminderOffsets: "7, 30 ،60",
    });
    expect(v.code).toBe("work_permit");
    expect(v.reminderOffsets).toEqual([60, 30, 7]);
    expect(
      documentCategoryInput.safeParse({ code: "x1", nameAr: "a", nameEn: "b", reminderOffsets: "400" }).success,
    ).toBe(false);
  });
});
