/**
 * Payroll presets for every new company (MODULES J; CALCULATIONS §1.2): the usual Saudi salary
 * components with their wage-base flags, and a standard structure (basic + housing 25% +
 * transport 10%). HR changes them freely; the flags marked VERIFY in §1.2 are presets only.
 */

export type ComponentPreset = {
  code: string;
  nameAr: string;
  nameEn: string;
  kind: "earning" | "deduction";
  nature: "fixed" | "variable";
  inBasic: boolean;
  inFixedGross: boolean;
  inContributory: boolean;
  inEos: boolean;
  inEncashment: boolean;
  inLoanCap: boolean;
  prorate: boolean;
  payslipOrder: number;
};

const fixedEarning = (
  code: string,
  nameAr: string,
  nameEn: string,
  order: number,
  flags: Partial<ComponentPreset>,
): ComponentPreset => ({
  code,
  nameAr,
  nameEn,
  kind: "earning",
  nature: "fixed",
  inBasic: false,
  inFixedGross: true,
  inContributory: false,
  inEos: false,
  inEncashment: false,
  // LOAN_CAP is FIXED_GROSS in the preset (§1.2, VERIFY).
  inLoanCap: true,
  prorate: true,
  payslipOrder: order,
  ...flags,
});

const variable = (
  code: string,
  nameAr: string,
  nameEn: string,
  kind: "earning" | "deduction",
  order: number,
): ComponentPreset => ({
  code,
  nameAr,
  nameEn,
  kind,
  nature: "variable",
  inBasic: false,
  inFixedGross: false,
  inContributory: false,
  inEos: false,
  inEncashment: false,
  inLoanCap: false,
  prorate: false,
  payslipOrder: order,
});

export const PAYROLL_COMPONENT_PRESETS: ComponentPreset[] = [
  fixedEarning("BASIC", "الراتب الأساسي", "Basic salary", 10, {
    inBasic: true,
    inContributory: true,
    inEos: true,
    inEncashment: true,
  }),
  fixedEarning("HOUSING", "بدل السكن", "Housing allowance", 20, {
    inContributory: true,
    inEos: true,
    inEncashment: true,
  }),
  fixedEarning("TRANSPORT", "بدل النقل", "Transport allowance", 30, {}),
  fixedEarning("OTHER_ALLOWANCE", "بدلات أخرى", "Other allowances", 40, {}),
  variable("BONUS", "مكافأة", "Bonus", "earning", 60),
  variable("COMMISSION", "عمولة", "Commission", "earning", 70),
  variable("OTHER_EARNING", "استحقاق آخر", "Other earning", "earning", 80),
  {
    ...variable("FIXED_DEDUCTION", "استقطاع ثابت", "Fixed deduction", "deduction", 110),
    nature: "fixed",
    prorate: true,
  },
  variable("OTHER_DEDUCTION", "استقطاع آخر", "Other deduction", "deduction", 120),
];

export type StructureLinePreset =
  | { componentCode: string; calc: "amount" }
  | {
      componentCode: string;
      calc: "percent";
      percent: number;
      ofComponentCode: string;
    };

export const STANDARD_STRUCTURE = {
  code: "STANDARD",
  nameAr: "الهيكل القياسي",
  nameEn: "Standard structure",
  lines: [
    { componentCode: "BASIC", calc: "amount" },
    { componentCode: "HOUSING", calc: "percent", percent: 25, ofComponentCode: "BASIC" },
    { componentCode: "TRANSPORT", calc: "percent", percent: 10, ofComponentCode: "BASIC" },
  ] as StructureLinePreset[],
};
