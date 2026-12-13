import { describe, expect, it } from "vitest";
import { demographics } from "../src/catalogue/employees";
import { turnoverRows } from "../src/catalogue/documents-turnover";
import { varianceRows } from "../src/catalogue/payroll-loans";
import {
  attendanceRate,
  averageTenure,
  isVoluntary,
  leaveLiability,
  retentionRate,
  tenureYears,
  turnoverRate,
  variance,
} from "../src/formulas";
import { lastTwelveMonths } from "../src/analytics";
import { REPORTS } from "../src/engine";
import { paramsSchema } from "../src/types";

// Golden cases of CALCULATIONS §13 (D77).
describe("report formulas (D77)", () => {
  it("RP-01 turnover: leavers over the average of start and end headcount", () => {
    expect(turnoverRate(3, 50, 46)).toBe(6.25);
    expect(turnoverRate(0, 10, 10)).toBe(0);
    expect(turnoverRate(1, 0, 0)).toBeNull();
  });

  it("RP-02 retention: still employed at the end over headcount at the start", () => {
    expect(retentionRate(47, 50)).toBe(94);
    expect(retentionRate(2, 3)).toBe(66.67);
    expect(retentionRate(0, 0)).toBeNull();
  });

  it("RP-03 attendance rate: present (late and partial included) over scheduled days", () => {
    expect(attendanceRate(19, 20)).toBe(95);
    expect(attendanceRate(0, 0)).toBeNull();
  });

  it("RP-04 tenure: years of service as end of service counts them, averaged", () => {
    expect(tenureYears("2020-01-01", "2024-12-31")).toBe(5);
    expect(tenureYears("2024-07-01", "2024-12-31")).toBe(0.5);
    expect(tenureYears("2025-01-01", "2024-12-31")).toBe(0);
    expect(averageTenure([5, 0.5, 2.25])).toBe(2.58);
    expect(averageTenure([])).toBeNull();
  });

  it("RP-05 leave liability: days × the encashment base ÷ 30, nothing for a negative balance", () => {
    expect(leaveLiability("12.5", "9000")).toEqual({ dailyWage: "300.00", amount: "3750.00" });
    expect(leaveLiability("10", "10000")).toEqual({ dailyWage: "333.33", amount: "3333.33" });
    expect(leaveLiability("-2", "9000").amount).toBe("0.00");
  });

  it("RP-06 voluntary exits are resignations only", () => {
    expect(isVoluntary("resignation")).toBe(true);
    expect(isVoluntary("termination")).toBe(false);
    expect(isVoluntary(null)).toBe(false);
  });

  it("RP-07 variance against the previous period", () => {
    expect(variance("1000", "1100")).toEqual({ change: "100.00", changePct: 10 });
    expect(variance("0", "500")).toEqual({ change: "500.00", changePct: null });
  });
});

describe("report rows", () => {
  it("turnover groups count people at the start and end of the range", () => {
    const rows = turnoverRows(
      [
        { employeeId: "a", group: "X", hire: "2020-01-01", exit: null, exitType: null },
        { employeeId: "b", group: "X", hire: "2020-01-01", exit: "2026-02-10", exitType: "resignation" },
        { employeeId: "c", group: "X", hire: "2026-03-01", exit: null, exitType: null },
        { employeeId: "d", group: "X", hire: "2019-01-01", exit: "2026-03-05", exitType: "termination" },
      ],
      "2026-01-01",
      "2026-03-31",
    );
    expect(rows).toEqual([
      {
        group: "X",
        headcountStart: 3,
        headcountEnd: 2,
        leavers: 2,
        voluntary: 1,
        involuntary: 1,
        turnoverPct: 80,
        retained: 1,
        retentionPct: 33.33,
      },
    ]);
  });

  it("demographics shares add up per dimension", () => {
    const rows = demographics(
      [
        { gender: "male", nationality: "SA", birthDate: "1990-06-01", marital: "married" },
        { gender: "female", nationality: "EG", birthDate: null, marital: null },
      ],
      "2026-01-01",
    );
    expect(rows.filter((r) => r.dimension === "gender").map((r) => r.percent)).toEqual([50, 50]);
    expect(rows.find((r) => r.dimension === "age" && r.value === "35-44")?.count).toBe(1);
    expect(rows.find((r) => r.dimension === "age" && r.value === "unknown")?.count).toBe(1);
  });

  it("variance compares each company's latest period with the month before", () => {
    const base = { companyId: "c1", company: "Co", number: "E1", name: "A" };
    const rows = varianceRows(
      [
        { ...base, employeeId: "e1", m: 2026 * 12 + 0, net: "1000" },
        { ...base, employeeId: "e1", m: 2026 * 12 + 1, net: "1200" },
        { ...base, employeeId: "e2", number: "E2", m: 2026 * 12 + 1, net: "500" },
      ],
      2026 * 12 + 1,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      previousPeriod: "2026-01",
      currentPeriod: "2026-02",
      change: "200.00",
      changePct: 20,
    });
    expect(rows[1]).toMatchObject({ previousNet: "0.00", currentNet: "500.00", changePct: null });
  });

  it("the dashboard covers the 12 months ending this month", () => {
    const m = lastTwelveMonths("2026-12-12");
    expect(m).toHaveLength(12);
    expect(m[0]).toEqual({ month: "2026-01", start: "2026-01-01", end: "2026-01-31" });
    expect(m[11]).toEqual({ month: "2026-12", start: "2026-12-01", end: "2026-12-12" });
  });
});

describe("catalogue", () => {
  it("covers every MODULES Q area with unique, valid codes", () => {
    const codes = REPORTS.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) expect(c).toMatch(/^[a-z]+\.[a-zA-Z]{2,40}$/);
    expect(new Set(REPORTS.map((r) => r.area)).size).toBe(9);
  });

  it("money columns appear only in reports a non-payroll permission opens", () => {
    for (const r of REPORTS) {
      if (r.permission === "report.payroll.view" || r.permission === "report.loan.view") continue;
      for (const c of r.columns.filter((x) => x.kind === "money")) expect(c.money, `${r.code}.${c.key}`).toBe(true);
    }
  });

  it("validates the range", () => {
    expect(paramsSchema.safeParse({ from: "2026-01-01", to: "2026-03-31" }).success).toBe(true);
    expect(paramsSchema.safeParse({ from: "2026-04-01", to: "2026-03-31" }).success).toBe(false);
    expect(paramsSchema.safeParse({ from: "2020-01-01", to: "2026-03-31" }).success).toBe(false);
  });
});
