import { describe, expect, it } from "vitest";
import {
  DOCUMENT_CATEGORY_PRESETS,
  addDays,
  dueReminders,
  expiryStatus,
  formatHijri,
  gregorianOfHijri,
  hijriOf,
  isValidIban,
  isValidSaudiIban,
  isValidSaudiIdNumber,
  normalizeIban,
  parseHijri,
  probationEnd,
  probationLength,
  statusOn,
} from "../src";

describe("Saudi identity numbers", () => {
  it("accepts numbers with a valid check digit and the right first digit", () => {
    expect(isValidSaudiIdNumber("1000000008", "national_id")).toBe(true);
    expect(isValidSaudiIdNumber("2000000006", "iqama")).toBe(true);
  });
  it("rejects a wrong check digit, a wrong prefix or a wrong length", () => {
    expect(isValidSaudiIdNumber("1000000007", "national_id")).toBe(false);
    expect(isValidSaudiIdNumber("2000000006", "national_id")).toBe(false);
    expect(isValidSaudiIdNumber("1000000008", "iqama")).toBe(false);
    expect(isValidSaudiIdNumber("100000008", "national_id")).toBe(false);
    expect(isValidSaudiIdNumber("10000000080", "national_id")).toBe(false);
    expect(isValidSaudiIdNumber("3000000004", "iqama")).toBe(false);
  });
});

describe("IBAN", () => {
  it("normalises spaces and case", () => {
    expect(normalizeIban(" sa03 8000 0000 6080 1016 7519 ")).toBe("SA0380000000608010167519");
  });
  it("checks mod 97 and the Saudi format", () => {
    expect(isValidSaudiIban("SA03 8000 0000 6080 1016 7519")).toBe(true);
    expect(isValidSaudiIban("SA04 8000 0000 6080 1016 7519")).toBe(false);
    expect(isValidSaudiIban("SA0380000000608010167")).toBe(false);
    expect(isValidIban("GB82 WEST 1234 5698 7654 32")).toBe(true);
    expect(isValidSaudiIban("GB82 WEST 1234 5698 7654 32")).toBe(false);
  });
});

describe("Hijri entry (D25)", () => {
  it("round-trips through hijriOf over several years", () => {
    for (let iso = "2024-01-01"; iso < "2030-12-31"; iso = addDays(iso, 37)) {
      expect(gregorianOfHijri(hijriOf(iso))).toBe(iso);
    }
  });
  it("returns null for a day that doesn't exist or out of range", () => {
    expect(gregorianOfHijri({ year: 1447, month: 13, day: 1 })).toBeNull();
    expect(gregorianOfHijri({ year: 1447, month: 1, day: 31 })).toBeNull();
    expect(gregorianOfHijri({ year: 900, month: 1, day: 1 })).toBeNull();
    const short = [...Array(12).keys()]
      .map((m) => ({ year: 1447, month: m + 1, day: 30 }))
      .find((h) => gregorianOfHijri(h) === null);
    expect(short).toBeDefined();
  });
  it("parses and formats YYYY-MM-DD", () => {
    expect(parseHijri("1447-09-01")).toEqual({ year: 1447, month: 9, day: 1 });
    expect(parseHijri("1447-9-1")).toBeNull();
    expect(formatHijri({ year: 1447, month: 9, day: 1 })).toBe("1447-09-01");
  });
});

describe("probation and status", () => {
  it("ends on the last day of probation", () => {
    expect(probationEnd("2026-01-01", 90)).toBe("2026-03-31");
    expect(probationEnd("2026-01-01", 0)).toBeNull();
    expect(probationLength("2026-01-01", "2026-03-31")).toBe(90);
  });
  it("derives the status from the period dates", () => {
    const p = { hireDate: "2026-01-01", probationEndDate: "2026-03-31", noticeGivenOn: null, exitDate: null };
    expect(statusOn(p, "2025-12-31")).toBe("pre_boarding");
    expect(statusOn(p, "2026-03-31")).toBe("probation");
    expect(statusOn(p, "2026-04-01")).toBe("active");
    const leaving = { ...p, noticeGivenOn: "2026-06-01", exitDate: "2026-06-30" };
    expect(statusOn(leaving, "2026-06-30")).toBe("on_notice");
    expect(statusOn(leaving, "2026-07-01")).toBe("exited");
  });
});

describe("document expiry", () => {
  const offsets = [60, 30, 7];
  it("classifies valid, expiring and expired", () => {
    expect(expiryStatus("2026-12-31", "2026-10-01", offsets)).toBe("valid");
    expect(expiryStatus("2026-12-31", "2026-11-01", offsets)).toBe("expiring");
    expect(expiryStatus("2026-12-31", "2026-12-31", offsets)).toBe("expiring");
    expect(expiryStatus("2026-12-31", "2027-01-01", offsets)).toBe("expired");
  });
  it("sends each offset once and only the most urgent when several are due (F AC2)", () => {
    expect(dueReminders("2026-12-31", "2026-10-31", offsets, new Set())).toEqual({ send: null, record: [] });
    expect(dueReminders("2026-12-31", "2026-11-01", offsets, new Set())).toEqual({ send: 60, record: [60] });
    expect(dueReminders("2026-12-31", "2026-11-02", offsets, new Set([60]))).toEqual({ send: null, record: [] });
    expect(dueReminders("2026-12-31", "2026-12-28", offsets, new Set())).toEqual({ send: 7, record: [60, 30, 7] });
    expect(dueReminders("2026-12-31", "2027-01-05", offsets, new Set([60, 30, 7]))).toEqual({ send: 0, record: [0] });
  });
  it("has the eight Saudi presets", () => {
    expect(DOCUMENT_CATEGORY_PRESETS.map((p) => p.code)).toEqual([
      "national_id",
      "iqama",
      "passport",
      "visa",
      "contract",
      "certificate",
      "driving_licence",
      "medical_insurance",
    ]);
  });
});
