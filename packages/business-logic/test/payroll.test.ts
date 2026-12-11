import { describe, expect, it } from "vitest";
import {
  type ComponentMeta,
  type PayInput,
  type PayrollRules,
  Decimal,
  SAUDI_SI_RATES,
  SAUDI_SI_SCHEME,
  calculatePay,
  contributions,
  deferInstallments,
  employedFraction,
  installmentOverCap,
  installmentSchedule,
  overtimeHourlyPay,
} from "../src";

// Golden cases (CALCULATIONS §3, §5, §7, §8, §9). Amounts must match the documented lines exactly.

const comp = (id: string, flags: Partial<ComponentMeta>): ComponentMeta => ({
  id,
  code: id,
  nameAr: id,
  nameEn: id,
  kind: "earning",
  nature: "fixed",
  inBasic: false,
  inFixedGross: true,
  inContributory: false,
  inLoanCap: true,
  prorate: true,
  order: 10,
  ...flags,
});

const COMPONENTS = new Map<string, ComponentMeta>([
  ["BASIC", comp("BASIC", { inBasic: true, inContributory: true, order: 10 })],
  ["HOUSING", comp("HOUSING", { inContributory: true, order: 20 })],
  ["TRANSPORT", comp("TRANSPORT", { order: 30 })],
  ["BONUS", comp("BONUS", { nature: "variable", inFixedGross: false, inLoanCap: false, prorate: false, order: 60 })],
  ["FINE", comp("FINE", { kind: "deduction", nature: "variable", inFixedGross: false, inLoanCap: false, order: 120 })],
]);

const RULES: PayrollRules = {
  prorationMethod: "CALENDAR_DAYS",
  dailyRateDivisor: "THIRTY",
  standardDailyHours: 8,
  deductionCapPercent: 50,
  overtime: {
    mode: "ART_107",
    grossFactor: 1,
    basicFactor: 0.5,
    multiplier: 1.5,
    base: "BASIC",
    restDayMultiplier: null,
  },
};

const salary = (basic: number, housing: number, transport = 0) =>
  [
    { componentId: "BASIC", amount: new Decimal(basic) },
    { componentId: "HOUSING", amount: new Decimal(housing) },
    ...(transport ? [{ componentId: "TRANSPORT", amount: new Decimal(transport) }] : []),
  ] as { componentId: string; amount: Decimal }[];

const LEGACY_SAUDI = { saudi: true, registeredOn: "2015-01-01", exempt: false };

function input(over: Partial<PayInput> & { month?: string }): PayInput {
  const month = over.month ?? "2026-04";
  const start = `${month}-01`;
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return {
    period: { start, end },
    employed: { from: start, to: end },
    segments: [{ from: start, to: end, lines: salary(10_000, 2_500, 1_000) }],
    components: COMPONENTS,
    rules: RULES,
    workingDays: 22,
    overtime: [],
    absences: [],
    leaveDays: [],
    inputs: [],
    adjustments: [],
    si: null,
    installments: [],
    ...over,
  };
}

const line = (r: ReturnType<typeof calculatePay>, code: string) =>
  r.lines.find((l) => l.code === code)?.amount.toFixed(2);

describe("overtime (CALCULATIONS §5)", () => {
  it("OT-01: 10 hours on a 13,500 fixed gross (basic 10,000) pay 770.83", () => {
    const per = overtimeHourlyPay(
      RULES.overtime,
      { basic: new Decimal(10_000).div(240), fixedGross: new Decimal(13_500).div(240) },
      "workday",
    );
    expect(per.times(10).toDecimalPlaces(2).toFixed(2)).toBe("770.83");
    const r = calculatePay(input({ overtime: [{ date: "2026-04-05", minutes: 600, kind: "workday" }] }));
    expect(line(r, "OVERTIME")).toBe("770.83");
  });

  it("uses the rest-day multiplier in multiplier mode", () => {
    const rules = { ...RULES.overtime, mode: "MULTIPLIER" as const, restDayMultiplier: 2 };
    const hourly = { basic: new Decimal(240), fixedGross: new Decimal(480) };
    expect(overtimeHourlyPay(rules, hourly, "workday").toString()).toBe("360");
    expect(overtimeHourlyPay(rules, hourly, "holiday").toString()).toBe("480");
  });
});

describe("payroll (CALCULATIONS §3, §7)", () => {
  it("PAY-01: the standard month nets 11,652.08 and costs the employer 15,739.58", () => {
    const r = calculatePay(
      input({
        overtime: [{ date: "2026-04-05", minutes: 600, kind: "workday" }],
        absences: ["2026-04-12", "2026-04-13"],
        si: { scheme: SAUDI_SI_SCHEME, rates: SAUDI_SI_RATES, member: LEGACY_SAUDI },
        installments: [{ id: "i1", amount: new Decimal(500), nameAr: "قرض", nameEn: "Loan" }],
      }),
    );
    expect(line(r, "BASIC")).toBe("10000.00");
    expect(line(r, "HOUSING")).toBe("2500.00");
    expect(line(r, "TRANSPORT")).toBe("1000.00");
    expect(line(r, "OVERTIME")).toBe("770.83");
    expect(r.gross.toFixed(2)).toBe("14270.83");
    expect(line(r, "ABSENCE")).toBe("900.00");
    expect(line(r, "SI_EMPLOYEE")).toBe("1218.75");
    expect(line(r, "LOAN")).toBe("500.00");
    expect(r.deductions.toFixed(2)).toBe("2618.75");
    expect(r.net.toFixed(2)).toBe("11652.08");
    expect(line(r, "SI_EMPLOYER")).toBe("1468.75");
    expect(r.gross.plus(r.employerCost).toFixed(2)).toBe("15739.58");
    expect(r.cap.toFixed(2)).toBe("7135.42");
    expect(r.flags).toEqual({ capExceeded: false, negativeNet: false, noSalary: false });
  });

  it("PAY-02: a joiner on 16 March is paid 16/31 by calendar days and 15/30 by the 30-day method", () => {
    const joiner = (method: PayrollRules["prorationMethod"]) =>
      calculatePay(
        input({
          month: "2026-03",
          employed: { from: "2026-03-16", to: "2026-03-31" },
          segments: [{ from: "2026-03-16", to: "2026-03-31", lines: salary(7_200, 1_800) }],
          rules: { ...RULES, prorationMethod: method },
        }),
      );
    const calendar = joiner("CALENDAR_DAYS");
    expect([line(calendar, "BASIC"), line(calendar, "HOUSING"), calendar.gross.toFixed(2)]).toEqual([
      "3716.13",
      "929.03",
      "4645.16",
    ]);
    const thirty = joiner("THIRTY_DAY");
    expect([line(thirty, "BASIC"), line(thirty, "HOUSING"), thirty.gross.toFixed(2)]).toEqual([
      "3600.00",
      "900.00",
      "4500.00",
    ]);
  });

  it("PAY-03: 10 sick days at 75% on a 13,500 fixed gross deduct 1,125.00", () => {
    const days = Array.from({ length: 10 }, (_, i) => ({
      date: `2026-04-${String(i + 6).padStart(2, "0")}`,
      fraction: 1,
      payPercent: 75,
      key: "SICK",
      nameAr: "إجازة مرضية",
      nameEn: "Sick leave",
    }));
    const r = calculatePay(input({ leaveDays: days }));
    expect(line(r, "LEAVE")).toBe("1125.00");
    expect(r.lines.find((l) => l.code === "LEAVE")?.labelEn).toBe("Sick leave (75%)");
  });

  it("the 30-day method: a full month is 30/30, a February joiner on the 15th is 16/30", () => {
    expect(employedFraction("THIRTY_DAY", "2026-01-01", "2026-01-01", "2026-01-31").toString()).toBe("1");
    expect(employedFraction("THIRTY_DAY", "2026-02-01", "2026-02-15", "2026-02-28").times(30).toString()).toBe("16");
    expect(employedFraction("CALENDAR_DAYS", "2026-02-01", "2026-02-15", "2026-02-28").times(28).toString()).toBe("14");
  });

  it("splits a mid-month raise into segments and rounds each line once (§3.3)", () => {
    const r = calculatePay(
      input({
        month: "2026-03",
        segments: [
          { from: "2026-03-01", to: "2026-03-15", lines: [{ componentId: "BASIC", amount: new Decimal(6_200) }] },
          { from: "2026-03-16", to: "2026-03-31", lines: [{ componentId: "BASIC", amount: new Decimal(9_300) }] },
        ],
      }),
    );
    // 6,200 × 15/31 + 9,300 × 16/31 = 3,000 + 4,800.
    expect(line(r, "BASIC")).toBe("7800.00");
  });

  it("unpaid days outside employment aren't deducted again; leavers are prorated", () => {
    const r = calculatePay(
      input({
        employed: { from: "2026-04-01", to: "2026-04-15" },
        segments: [{ from: "2026-04-01", to: "2026-04-15", lines: salary(9_000, 0) }],
        absences: ["2026-04-10", "2026-04-20"],
      }),
    );
    expect(line(r, "BASIC")).toBe("4500.00");
    expect(line(r, "ABSENCE")).toBe("300.00");
  });

  it("flags deductions above the cap and a negative net", () => {
    const capped = calculatePay(
      input({ installments: [{ id: "i", amount: new Decimal(7_000), nameAr: "ق", nameEn: "Loan" }] }),
    );
    expect(capped.flags.capExceeded).toBe(true);
    expect(capped.flags.negativeNet).toBe(false);
    const negative = calculatePay(input({ inputs: [{ componentId: "FINE", amount: new Decimal(20_000) }] }));
    expect(negative.flags.negativeNet).toBe(true);
    expect(negative.net.toFixed(2)).toBe("-6500.00");
  });

  it("an off-cycle run pays only its own inputs", () => {
    const r = calculatePay(input({ offCycle: true, inputs: [{ componentId: "BONUS", amount: new Decimal(2_500) }] }));
    expect(r.lines.map((l) => l.code)).toEqual(["BONUS"]);
    expect(r.net.toFixed(2)).toBe("2500.00");
    expect(r.flags.noSalary).toBe(false);
  });

  it("flags an employee with no salary for the period", () => {
    expect(calculatePay(input({ segments: [] })).flags.noSalary).toBe(true);
  });
});

describe("social insurance (CALCULATIONS §8)", () => {
  const si = (member: typeof LEGACY_SAUDI, wage: number, date = "2026-04-30") =>
    contributions(SAUDI_SI_SCHEME, SAUDI_SI_RATES, member, new Decimal(wage), date, new Decimal(1))!;

  it("SI-01: Saudi at legacy rates, 12,500 → 1,218.75 and 1,468.75", () => {
    const r = si(LEGACY_SAUDI, 12_500);
    expect([r.employee.toFixed(2), r.employer.toFixed(2)]).toEqual(["1218.75", "1468.75"]);
  });

  it("SI-02: 50,000 is capped at 45,000 → 4,387.50 and 5,287.50", () => {
    const r = si(LEGACY_SAUDI, 50_000);
    expect([r.wage.toFixed(2), r.employee.toFixed(2), r.employer.toFixed(2)]).toEqual([
      "45000.00",
      "4387.50",
      "5287.50",
    ]);
  });

  it("SI-03: non-Saudi, 6,250 → employee 0.00, employer 125.00", () => {
    const r = si({ saudi: false, registeredOn: "2020-01-01", exempt: false }, 6_250);
    expect([r.employee.toFixed(2), r.employer.toFixed(2)]).toEqual(["0.00", "125.00"]);
  });

  it("SI-04: a Saudi new entrant in December 2026 pays the 10% annuities step", () => {
    const r = si({ saudi: true, registeredOn: "2025-02-01", exempt: false }, 12_500, "2026-12-31");
    expect([r.employee.toFixed(2), r.employer.toFixed(2)]).toEqual(["1343.75", "1593.75"]);
    // Before the July 2026 step the same member paid 9.5%.
    expect(
      si({ saudi: true, registeredOn: "2025-02-01", exempt: false }, 12_500, "2026-06-30").employee.toFixed(2),
    ).toBe("1281.25");
  });

  it("raises a wage below the floor; exempt members pay nothing", () => {
    expect(si(LEGACY_SAUDI, 1_000).wage.toFixed(2)).toBe("1500.00");
    expect(
      contributions(
        SAUDI_SI_SCHEME,
        SAUDI_SI_RATES,
        { ...LEGACY_SAUDI, exempt: true },
        new Decimal(9_000),
        "2026-04-30",
        new Decimal(1),
      ),
    ).toBeNull();
  });
});

describe("loans (CALCULATIONS §9, MODULES K)", () => {
  it("LN-01: 5,000.00 in 3 → 1,666.67, 1,666.67, 1,666.66", () => {
    const s = installmentSchedule(5_000, 3);
    expect(s.map((x) => x.toFixed(2))).toEqual(["1666.67", "1666.67", "1666.66"]);
    expect(s.reduce((a, b) => a.plus(b), new Decimal(0)).toFixed(2)).toBe("5000.00");
  });

  it("the installments always add up to the principal", () => {
    for (const [p, n] of [
      [1_000, 7],
      [12_345.67, 11],
      [0.05, 3],
      [99_999.99, 24],
    ] as const) {
      const total = installmentSchedule(p, n).reduce((a, b) => a.plus(b), new Decimal(0));
      expect(total.toFixed(2)).toBe(new Decimal(p).toFixed(2));
    }
  });

  it("LN-02: 1,000.00 against an 8,000.00 wage is above the 10% cap of 800.00", () => {
    expect(installmentOverCap(1_000, 8_000, 10)).toEqual({ cap: new Decimal("800"), over: true });
    expect(installmentOverCap(800, 8_000, 10).over).toBe(false);
  });

  it("AC2: deferring one installment moves it and the later ones by one period", () => {
    const rows = [
      { seq: 1, period: "2026-11", amount: "100" },
      { seq: 2, period: "2026-12", amount: "100" },
      { seq: 3, period: "2027-01", amount: "100" },
    ];
    expect(deferInstallments(rows, 2).map((r) => r.period)).toEqual(["2026-11", "2027-01", "2027-02"]);
  });
});
