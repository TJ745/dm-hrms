import { describe, expect, it } from "vitest";
import {
  Decimal,
  SAUDI_EOS_RULES,
  eosAward,
  excludedServiceDays,
  leaveEncashment,
  noticeCompensation,
  parseFactor,
  round2,
  serviceDuration,
} from "../src";

// Golden cases (CALCULATIONS §2, §6.4, §11). Amounts must match the documented values exactly.

const R = SAUDI_EOS_RULES;
const award = (hire: string, last: string, wage: string, exit: Parameters<typeof eosAward>[3], art87 = false) =>
  eosAward(R, new Decimal(wage), serviceDuration(hire, last).serviceYears, exit, art87).award.toFixed(2);

describe("service duration (§2)", () => {
  it("counts whole years, then months, then days, up to and including the last day", () => {
    const s = serviceDuration("2019-01-01", "2026-06-30");
    expect([s.years, s.months, s.days]).toEqual([7, 6, 0]);
    expect(s.serviceYears.toString()).toBe("7.5");
  });

  it("counts the remaining days over 365", () => {
    const s = serviceDuration("2020-03-15", "2026-06-30");
    expect([s.years, s.months, s.days]).toEqual([6, 3, 16]);
    expect(s.serviceYears.toFixed(6)).toBe(
      new Decimal(6).plus(new Decimal(3).div(12)).plus(new Decimal(16).div(365)).toFixed(6),
    );
  });

  it("takes excluded days off the end", () => {
    const s = serviceDuration("2019-01-01", "2026-06-30", 30);
    expect([s.years, s.months, s.days]).toEqual([7, 5, 0]);
  });

  it("is zero when nothing is left", () => {
    expect(serviceDuration("2026-06-01", "2026-06-10", 20).serviceYears.toString()).toBe("0");
  });

  it("excludes unpaid leave beyond the threshold, per service year", () => {
    const days = (from: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({
        date: new Date(Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10) + i))
          .toISOString()
          .slice(0, 10),
        amount: new Decimal(1),
      }));
    // 25 days in the first service year (5 over), 20 in the second (none over), 30.5 in the third.
    const unpaid = [
      ...days("2020-03-01", 25),
      ...days("2021-02-01", 20),
      ...days("2022-02-01", 30),
      { date: "2022-12-01", amount: new Decimal("0.5") },
    ];
    expect(excludedServiceDays("2020-01-01", unpaid, 20)).toBe(5 + 0 + 10);
  });
});

describe("end-of-service award (§11.1)", () => {
  it("EOS-01: ended by the employer, 7.5 years, W 12,500", () => {
    expect(award("2019-01-01", "2026-06-30", "12500", "termination")).toBe("62500.00");
  });
  it("EOS-02: the same, resignation (⅔)", () => {
    expect(award("2019-01-01", "2026-06-30", "12500", "resignation")).toBe("41666.67");
  });
  it("EOS-03: resignation after 3 years 4 months (⅓)", () => {
    const a = eosAward(R, new Decimal(12500), serviceDuration("2023-03-01", "2026-06-30").serviceYears, "resignation");
    expect(round2(a.fullAward).toFixed(2)).toBe("20833.33");
    expect(a.award.toFixed(2)).toBe("6944.44");
  });
  it("EOS-04: resignation under 2 years gets nothing", () => {
    const s = serviceDuration("2024-08-01", "2026-06-30");
    expect([s.years, s.months, s.days]).toEqual([1, 11, 0]);
    expect(award("2024-08-01", "2026-06-30", "12500", "resignation")).toBe("0.00");
  });
  it("EOS-05: an Art. 87 exception gives the full award", () => {
    expect(award("2023-03-01", "2026-06-30", "12500", "resignation", true)).toBe("20833.33");
  });
  it("EOS-06: dismissal under Art. 80 gets nothing", () => {
    expect(award("2019-01-01", "2026-06-30", "12500", "termination_art80")).toBe("0.00");
    expect(award("2019-01-01", "2026-06-30", "12500", "termination_art80", true)).toBe("0.00");
  });
  it("EOS-07: ended by the employer, 12.25 years, W 20,000", () => {
    expect(serviceDuration("2014-04-01", "2026-06-30").serviceYears.toString()).toBe("12.25");
    expect(award("2014-04-01", "2026-06-30", "20000", "termination")).toBe("195000.00");
  });
  it("EOS-08: the same, resignation after 10 years (full)", () => {
    expect(award("2014-04-01", "2026-06-30", "20000", "resignation")).toBe("195000.00");
  });
  it("'other' exits take the full award in the preset (D64)", () => {
    expect(award("2019-01-01", "2026-06-30", "12500", "other")).toBe("62500.00");
  });
  it("reads factors as exact fractions", () => {
    expect(parseFactor("2/3").times(3).toString()).toBe("2");
    expect(parseFactor("0.5").toString()).toBe("0.5");
  });
});

describe("notice compensation (D63)", () => {
  const wage = new Decimal(13500);
  it("is nothing when notice was served", () => {
    const n = noticeCompensation(R, {
      exitType: "termination",
      noticeGivenOn: "2026-05-01",
      lastWorkingDay: "2026-06-30",
      monthlyWage: wage,
    });
    expect([n.by, n.servedDays, n.unservedDays, n.amount.toFixed(2)]).toEqual(["employer", 60, 0, "0.00"]);
  });
  it("is owed by an employee who resigned without serving it", () => {
    const n = noticeCompensation(R, {
      exitType: "resignation",
      noticeGivenOn: "2026-06-20",
      lastWorkingDay: "2026-06-30",
      monthlyWage: wage,
    });
    expect([n.unservedDays, n.amount.toFixed(2)]).toEqual([20, "-9000.00"]);
  });
  it("is owed to an employee the employer let go early", () => {
    const n = noticeCompensation(R, {
      exitType: "termination",
      noticeGivenOn: "2026-06-30",
      lastWorkingDay: "2026-06-30",
      monthlyWage: wage,
    });
    expect([n.unservedDays, n.amount.toFixed(2)]).toEqual([60, "27000.00"]);
  });
  it("doesn't apply to Art. 80, contract expiry or death", () => {
    for (const exitType of ["termination_art80", "contract_expiry", "death"] as const)
      expect(
        noticeCompensation(R, {
          exitType,
          noticeGivenOn: null,
          lastWorkingDay: "2026-06-30",
          monthlyWage: wage,
        }).amount.toFixed(2),
      ).toBe("0.00");
  });
});

describe("final settlement (§11.2)", () => {
  it("LV-05: 12.5 unused days on an encashment base of 12,500", () => {
    expect(leaveEncashment(new Decimal("12.5"), new Decimal(12500)).toFixed(2)).toBe("5208.33");
  });
  it("FS-01: unpaid June salary, EOS-01, LV-05 and a 3,000 loan balance", () => {
    const salary = new Decimal("13500").minus("1218.75");
    const eos = eosAward(
      R,
      new Decimal(12500),
      serviceDuration("2019-01-01", "2026-06-30").serviceYears,
      "termination",
    );
    const total = salary
      .plus(eos.award)
      .plus(leaveEncashment(new Decimal("12.5"), new Decimal(12500)))
      .minus(3000);
    expect(total.toFixed(2)).toBe("76989.58");
  });
});
