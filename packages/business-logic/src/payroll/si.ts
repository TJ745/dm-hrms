import { Decimal, round2 } from "../money";

/**
 * Social-insurance contributions (CALCULATIONS §8, D17). A configurable scheme: branches with
 * employee and employer rates by nationality group and registration cohort, effective-dated,
 * on the contributory wage clamped to a floor and a ceiling. It does not connect to GOSI.
 */

export type SiNationalityGroup = "saudi" | "non_saudi" | "any";

export type SiRate = {
  branchCode: string;
  nationalityGroup: SiNationalityGroup;
  /** Registered on or after this date (null: no lower bound). */
  cohortFrom: string | null;
  /** Registered before this date (null: no upper bound). */
  cohortTo: string | null;
  employeeRate: Decimal | number | string;
  employerRate: Decimal | number | string;
  effectiveFrom: string;
  /** Exclusive; null: open. */
  effectiveTo: string | null;
};

export type SiSchemeVersion = {
  ceiling: Decimal | number | string;
  floor: Decimal | number | string;
  /** Prorate contributions for a partial month (preset: no; VERIFY). */
  prorate: boolean;
};

export type SiMember = {
  saudi: boolean;
  /** The cohort date: when the employee was first registered (falls back to the hire date). */
  registeredOn: string;
  exempt: boolean;
};

export type SiResult = {
  wage: Decimal;
  employeeRate: Decimal;
  employerRate: Decimal;
  employee: Decimal;
  employer: Decimal;
  branches: { branchCode: string; employeeRate: string; employerRate: string }[];
};

/** The rate rows that apply to a member on a date. */
export function applicableRates(rates: readonly SiRate[], member: SiMember, date: string): SiRate[] {
  return rates.filter(
    (r) =>
      r.effectiveFrom <= date &&
      (r.effectiveTo === null || date < r.effectiveTo) &&
      (r.nationalityGroup === "any" || (r.nationalityGroup === "saudi") === member.saudi) &&
      (r.cohortFrom === null || member.registeredOn >= r.cohortFrom) &&
      (r.cohortTo === null || member.registeredOn < r.cohortTo),
  );
}

/**
 * The month's contributions: one employee share (a deduction) and one employer share (a cost),
 * each the summed branch rates on the clamped wage, rounded once (SI-01 to SI-04).
 */
export function contributions(
  scheme: SiSchemeVersion,
  rates: readonly SiRate[],
  member: SiMember,
  contributoryWage: Decimal,
  date: string,
  employedFraction: Decimal,
): SiResult | null {
  if (member.exempt || contributoryWage.lte(0)) return null;
  const rows = applicableRates(rates, member, date);
  if (rows.length === 0) return null;
  let wage = Decimal.min(Decimal.max(contributoryWage, new Decimal(scheme.floor)), new Decimal(scheme.ceiling));
  if (scheme.prorate) wage = wage.times(employedFraction);
  const employeeRate = rows.reduce((s, r) => s.plus(r.employeeRate), new Decimal(0));
  const employerRate = rows.reduce((s, r) => s.plus(r.employerRate), new Decimal(0));
  return {
    wage,
    employeeRate,
    employerRate,
    employee: round2(wage.times(employeeRate).div(100)),
    employer: round2(wage.times(employerRate).div(100)),
    branches: rows.map((r) => ({
      branchCode: r.branchCode,
      employeeRate: new Decimal(r.employeeRate).toString(),
      employerRate: new Decimal(r.employerRate).toString(),
    })),
  };
}

/** The Saudi preset scheme (§8.1; VERIFY every rate with GOSI's publications). Rates in %. */
export const SAUDI_SI_COHORT_DATE = "2024-07-03";
export const SI_EPOCH = "2000-01-01";

export const SAUDI_SI_SCHEME = {
  nameAr: "التأمينات الاجتماعية (السعودية)",
  nameEn: "Social insurance (Saudi Arabia)",
  ceiling: "45000",
  floor: "1500",
  prorate: false,
} as const;

const NEW_ENTRANT_STEPS: [string, string | null, string][] = [
  [SI_EPOCH, "2025-07-01", "9"],
  ["2025-07-01", "2026-07-01", "9.5"],
  ["2026-07-01", "2027-07-01", "10"],
  ["2027-07-01", "2028-07-01", "10.5"],
  ["2028-07-01", null, "11"],
];

export const SAUDI_SI_RATES: SiRate[] = [
  {
    branchCode: "annuities",
    nationalityGroup: "saudi",
    cohortFrom: null,
    cohortTo: SAUDI_SI_COHORT_DATE,
    employeeRate: "9",
    employerRate: "9",
    effectiveFrom: SI_EPOCH,
    effectiveTo: null,
  },
  ...NEW_ENTRANT_STEPS.map(([from, to, rate]): SiRate => ({
    branchCode: "annuities",
    nationalityGroup: "saudi",
    cohortFrom: SAUDI_SI_COHORT_DATE,
    cohortTo: null,
    employeeRate: rate,
    employerRate: rate,
    effectiveFrom: from,
    effectiveTo: to,
  })),
  {
    branchCode: "saned",
    nationalityGroup: "saudi",
    cohortFrom: null,
    cohortTo: null,
    employeeRate: "0.75",
    employerRate: "0.75",
    effectiveFrom: SI_EPOCH,
    effectiveTo: null,
  },
  {
    branchCode: "occupational_hazards",
    nationalityGroup: "any",
    cohortFrom: null,
    cohortTo: null,
    employeeRate: "0",
    employerRate: "2",
    effectiveFrom: SI_EPOCH,
    effectiveTo: null,
  },
];
