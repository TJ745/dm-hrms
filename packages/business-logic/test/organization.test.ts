import { describe, expect, it } from "vitest";
import { EID_DAYS, formatEmployeeNumber, hijriOf, saudiHolidayPreset } from "../src";

describe("Umm al-Qura dates (D43)", () => {
  it("matches the dates announced for 1446 AH", () => {
    expect(hijriOf("2025-03-30")).toEqual({ year: 1446, month: 10, day: 1 }); // Eid al-Fitr
    expect(hijriOf("2025-06-05")).toEqual({ year: 1446, month: 12, day: 9 }); // Day of Arafah
  });
});

describe("Saudi holiday preset (CALCULATIONS §10 #23)", () => {
  it("proposes both Eids, 4 days each, and the two national days, in date order", () => {
    expect(saudiHolidayPreset(2025)).toEqual([
      expect.objectContaining({
        presetCode: "sa.founding_day",
        dateFrom: "2025-02-22",
        dateTo: "2025-02-22",
        estimated: false,
      }),
      // The day after 29 Ramadan (29 March 2025), for 4 days.
      expect.objectContaining({
        presetCode: "sa.eid_al_fitr",
        dateFrom: "2025-03-30",
        dateTo: "2025-04-02",
        estimated: true,
      }),
      // From the Day of Arafah, for 4 days.
      expect.objectContaining({
        presetCode: "sa.eid_al_adha",
        dateFrom: "2025-06-05",
        dateTo: "2025-06-08",
        estimated: true,
      }),
      expect.objectContaining({ presetCode: "sa.national_day", dateFrom: "2025-09-23", dateTo: "2025-09-23" }),
    ]);
  });

  it("starts Eid al-Fitr the day after 29 Ramadan even when Ramadan has 30 days", () => {
    // 1447 AH: 29 Ramadan is 18 March 2026 and 1 Shawwal 20 March.
    const fitr = saudiHolidayPreset(2026).find((h) => h.presetCode === "sa.eid_al_fitr")!;
    expect(fitr).toMatchObject({ dateFrom: "2026-03-19", dateTo: "2026-03-22" });
  });

  it("can hold the same Eid twice in one Gregorian year", () => {
    const fitr = saudiHolidayPreset(2000).filter((h) => h.presetCode === "sa.eid_al_fitr");
    expect(fitr).toHaveLength(2);
    for (const h of saudiHolidayPreset(2000)) expect(h.dateFrom.startsWith("2000-")).toBe(true);
  });

  it("gives every Eid EID_DAYS days", () => {
    for (const year of [2027, 2028, 2029, 2030]) {
      for (const h of saudiHolidayPreset(year).filter((x) => x.estimated)) {
        const days = (Date.parse(h.dateTo) - Date.parse(h.dateFrom)) / 86_400_000 + 1;
        expect(days).toBe(EID_DAYS);
      }
    }
  });
});

describe("employee numbers (D21)", () => {
  it("pads to the minimum digits and grows past them", () => {
    expect(formatEmployeeNumber("E", 1, 4)).toBe("E0001");
    expect(formatEmployeeNumber("RYD", 42, 3)).toBe("RYD042");
    expect(formatEmployeeNumber("E", 10000, 4)).toBe("E10000");
    expect(() => formatEmployeeNumber("E", 0, 4)).toThrow();
  });
});
