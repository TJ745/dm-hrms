import { describe, expect, it } from "vitest";
import {
  type CalendarDay,
  Decimal,
  SAUDI_ANNUAL_STEPS,
  SAUDI_LEAVE_TYPES,
  addDays,
  addMonths,
  anniversaryIn,
  assignTiers,
  carriedToExpire,
  completedServiceMonths,
  completedServiceYears,
  countLeaveDays,
  entitlementOn,
  format4,
  grantsBetween,
  leaveYearOf,
  monthlyAccrual,
  round4,
  rollingSickYearStart,
  yearEnd,
} from "../src";

const total = (m: Map<string, Decimal>) => [...m.values()].reduce((s, v) => s.plus(v), new Decimal(0));

describe("golden cases (CALCULATIONS §6)", () => {
  it("LV-01: the step to 30 days mid-month accrues 9 days at 21 and 22 at 30", () => {
    const service = { hireDate: "2021-01-10", lastDay: null };
    expect(entitlementOn(SAUDI_ANNUAL_STEPS, service.hireDate, "2026-01-09")).toBe(21);
    expect(entitlementOn(SAUDI_ANNUAL_STEPS, service.hireDate, "2026-01-10")).toBe(30);
    const calendar = monthlyAccrual(SAUDI_ANNUAL_STEPS, service, "CALENDAR_YEAR", "2026-01-01", "2026-01-31");
    expect([...calendar.keys()]).toEqual(["2026-01-01"]);
    expect(format4(round4(total(calendar)))).toBe("2.2823");
    // On service years the month straddles two leave years; each part is its own entry.
    const service2 = monthlyAccrual(SAUDI_ANNUAL_STEPS, service, "SERVICE_YEAR", "2026-01-01", "2026-01-31");
    expect(new Map([...service2].map(([k, v]) => [k, format4(round4(v))]))).toEqual(
      new Map([
        ["2025-01-10", "0.5081"],
        ["2026-01-10", "1.7742"],
      ]),
    );
  });

  it("LV-02: a joiner on 16 March accrues 16/31 of a month", () => {
    const m = monthlyAccrual(
      SAUDI_ANNUAL_STEPS,
      { hireDate: "2026-03-16", lastDay: null },
      "CALENDAR_YEAR",
      "2026-03-01",
      "2026-03-31",
    );
    expect(format4(round4(total(m)))).toBe("0.9032");
  });

  it("LV-04: 12.5 days left with a cap of 10 carries 10 and expires 2.5", () => {
    const r = yearEnd(new Decimal("12.5"), new Decimal(10), "expire");
    expect([format4(r.carry), format4(r.expire), format4(r.encash)]).toEqual(["10.0000", "2.5000", "0.0000"]);
  });
});

describe("accrual and leave years", () => {
  it("accrues a full year to the entitlement", () => {
    const m = monthlyAccrual(
      SAUDI_ANNUAL_STEPS,
      { hireDate: "2020-01-01", lastDay: null },
      "CALENDAR_YEAR",
      "2022-01-01",
      "2022-12-31",
    );
    expect(format4(round4(total(m)))).toBe("21.0000");
  });

  it("stops on the last day of service", () => {
    const m = monthlyAccrual(
      SAUDI_ANNUAL_STEPS,
      { hireDate: "2020-01-01", lastDay: "2022-04-15" },
      "CALENDAR_YEAR",
      "2022-04-01",
      "2022-04-30",
    );
    expect(format4(round4(total(m)))).toBe(format4(round4(new Decimal(21).div(12).times(15).div(30))));
  });

  it("finds service and calendar leave years, with 29 February hires", () => {
    expect(leaveYearOf("2026-05-01", "CALENDAR_YEAR", "2021-03-15")).toEqual({
      start: "2026-01-01",
      end: "2026-12-31",
    });
    expect(leaveYearOf("2026-03-14", "SERVICE_YEAR", "2021-03-15")).toEqual({ start: "2025-03-15", end: "2026-03-14" });
    expect(leaveYearOf("2026-03-15", "SERVICE_YEAR", "2021-03-15")).toEqual({ start: "2026-03-15", end: "2027-03-14" });
    expect(anniversaryIn("2020-02-29", 2026)).toBe("2026-02-28");
    expect(completedServiceYears("2020-02-29", "2025-02-28")).toBe(5);
    expect(completedServiceMonths("2024-01-31", "2026-01-30")).toBe(23);
    expect(completedServiceMonths("2024-01-31", "2026-01-31")).toBe(24);
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
  });

  it("grants the entitlement up front, prorated for a joiner, or on anniversaries", () => {
    const upfront = grantsBetween(
      "upfront",
      SAUDI_ANNUAL_STEPS,
      { hireDate: "2026-07-01", lastDay: null },
      "CALENDAR_YEAR",
      "2026-06-01",
      "2027-01-01",
    );
    expect(upfront.map((g) => [g.date, format4(g.amount)])).toEqual([
      ["2026-07-01", format4(round4(new Decimal(21).times(184).div(365)))],
      ["2027-01-01", "21.0000"],
    ]);
    const anniversary = grantsBetween(
      "anniversary",
      SAUDI_ANNUAL_STEPS,
      { hireDate: "2021-01-10", lastDay: null },
      "SERVICE_YEAR",
      "2025-01-01",
      "2026-12-31",
    );
    expect(anniversary.map((g) => [g.date, g.amount.toNumber()])).toEqual([
      ["2025-01-10", 21],
      ["2026-01-10", 30],
    ]);
  });
});

const week = (from: string, kinds: CalendarDay["kind"][]): CalendarDay[] =>
  kinds.map((kind, i) => ({ date: addDays(from, i), employed: true, kind }));

describe("counting a request (MODULES I AC2)", () => {
  it("counts only the working days in a range spanning a weekend and a public holiday", () => {
    // Thursday 2026-09-17 to Thursday 2026-09-24: Fri and Sat off, 23 Sep National Day.
    const days = week("2026-09-17", ["work", "rest", "rest", "work", "work", "work", "holiday", "work"]);
    const r = countLeaveDays(days, { counting: "working_days", startHalf: false, endHalf: false });
    expect(r).toMatchObject({ ok: true, total: 5 });
    expect(r.ok && r.days.map((d) => d.date)).toEqual([
      "2026-09-17",
      "2026-09-20",
      "2026-09-21",
      "2026-09-22",
      "2026-09-24",
    ]);
  });

  it("counts every day for calendar-day types, and halves the first and last days", () => {
    const days = week("2026-09-17", ["work", "rest", "rest", "work"]);
    expect(countLeaveDays(days, { counting: "calendar_days", startHalf: false, endHalf: false })).toMatchObject({
      total: 4,
    });
    expect(countLeaveDays(days, { counting: "working_days", startHalf: true, endHalf: true })).toMatchObject({
      total: 1,
    });
    expect(
      countLeaveDays(days.slice(0, 1), { counting: "working_days", startHalf: true, endHalf: false }),
    ).toMatchObject({
      total: 0.5,
    });
  });

  it("refuses days outside employment, and a range with nothing to count", () => {
    expect(
      countLeaveDays([{ date: "2026-01-01", employed: false, kind: "work" }], {
        counting: "working_days",
        startHalf: false,
        endHalf: false,
      }),
    ).toEqual({ ok: false, reason: "notEmployed" });
    expect(
      countLeaveDays(week("2026-09-18", ["rest", "rest"]), {
        counting: "working_days",
        startHalf: false,
        endHalf: false,
      }),
    ).toEqual({ ok: false, reason: "nothingToCount" });
  });
});

describe("sick-pay tiers (CALCULATIONS §6.3)", () => {
  const tiers = SAUDI_LEAVE_TYPES.find((t) => t.code === "SICK")!.payTiers!;
  const days = (n: number, from = "2026-04-01") =>
    Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), fraction: 1 }));

  it("PAY-03 days: after 30 full-pay days, the next 10 are at 75%", () => {
    const r = assignTiers(30, days(10), tiers);
    expect(r.ok && r.days.every((d) => d.payPercent === 75)).toBe(true);
  });

  it("crosses tiers inside one request, averages a split half day, and stops after 120 days", () => {
    const r = assignTiers(88, days(3), tiers);
    expect(r.ok && r.days.map((d) => d.payPercent)).toEqual([75, 75, 0]);
    const half = assignTiers(29.5, [{ date: "2026-04-01", fraction: 1 }], tiers);
    expect(half.ok && half.days[0]!.payPercent).toBe(87.5);
    expect(assignTiers(119, days(2), tiers)).toEqual({ ok: false, reason: "exceeded" });
  });

  it("opens a new rolling sick year after twelve months", () => {
    expect(rollingSickYearStart([], "2026-03-01")).toBe("2026-03-01");
    expect(rollingSickYearStart(["2026-03-01", "2026-08-01"], "2027-02-28")).toBe("2026-03-01");
    expect(rollingSickYearStart(["2026-03-01", "2026-08-01"], "2027-03-01")).toBe("2027-03-01");
  });
});

describe("carried days and presets", () => {
  it("expires only the carried days not used first", () => {
    expect(format4(carriedToExpire(new Decimal(10), new Decimal(4)))).toBe("6.0000");
    expect(format4(carriedToExpire(new Decimal(10), new Decimal(12)))).toBe("0.0000");
    expect(yearEnd(new Decimal(-2), new Decimal(10), "expire").carry.toNumber()).toBe(-2);
    expect(yearEnd(new Decimal(15), null, "expire").carry.toNumber()).toBe(15);
    expect(format4(yearEnd(new Decimal(12), new Decimal(10), "encash").encash)).toBe("2.0000");
  });

  it("creates every Saudi preset, with Iddah and emergency leave inactive (D54)", () => {
    expect(SAUDI_LEAVE_TYPES.map((t) => t.code)).toEqual([
      "ANNUAL",
      "SICK",
      "MATERNITY",
      "PATERNITY",
      "MARRIAGE",
      "BEREAVEMENT",
      "HAJJ",
      "EXAM",
      "IDDAH",
      "UNPAID",
      "EMERGENCY",
      "COMP",
    ]);
    expect(SAUDI_LEAVE_TYPES.filter((t) => !t.active).map((t) => t.code)).toEqual(["IDDAH", "EMERGENCY"]);
    expect(SAUDI_LEAVE_TYPES.find((t) => t.code === "PATERNITY")!.maxPerRequest).toBe(3);
  });
});
