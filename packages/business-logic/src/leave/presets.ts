import type { EntitlementStep } from "./accrual";
import type { LeaveCounting, LeaveUnit, PayTier, TierYearBasis } from "./rules";

/**
 * Saudi preset leave types (CALCULATIONS §6.5 and §10, D54), created for every company. Every
 * value is "to be confirmed" (VERIFY) and HR can change any of them. Iddah has no settled
 * duration, so it starts inactive with none; emergency leave is company-defined, so it starts
 * inactive too.
 */

export const LEAVE_CATEGORIES = [
  "annual",
  "sick",
  "maternity",
  "paternity",
  "marriage",
  "bereavement",
  "hajj",
  "exam",
  "iddah",
  "unpaid",
  "emergency",
  "compensatory",
  "custom",
] as const;
export type LeaveCategory = (typeof LEAVE_CATEGORIES)[number];

export type LeaveEligibility = {
  minServiceMonths?: number;
  gender?: "male" | "female";
  oncePerEmployment?: boolean;
};

export type LeaveTypePreset = {
  code: string;
  category: Exclude<LeaveCategory, "custom">;
  nameAr: string;
  nameEn: string;
  unit: LeaveUnit;
  counting: LeaveCounting;
  /** Pay for every day (0–100) when there are no tiers. */
  paidPercent: number;
  payTiers: PayTier[] | null;
  tierYearBasis: TierYearBasis | null;
  /** Requests take days from the ledger balance (annual, compensatory). */
  usesBalance: boolean;
  requiresAttachment: boolean;
  allowAdvance: boolean;
  maxPerRequest: number | null;
  maxPerYear: number | null;
  eligibility: LeaveEligibility;
  active: boolean;
};

const base = {
  unit: "day",
  counting: "working_days",
  paidPercent: 100,
  payTiers: null,
  tierYearBasis: null,
  usesBalance: false,
  requiresAttachment: false,
  allowAdvance: true,
  maxPerRequest: null,
  maxPerYear: null,
  eligibility: {},
  active: true,
} as const satisfies Partial<LeaveTypePreset>;

export const SAUDI_LEAVE_TYPES: readonly LeaveTypePreset[] = [
  {
    ...base,
    code: "ANNUAL",
    category: "annual",
    nameAr: "إجازة سنوية",
    nameEn: "Annual leave",
    unit: "half_day",
    usesBalance: true,
  },
  {
    ...base,
    code: "SICK",
    category: "sick",
    nameAr: "إجازة مرضية",
    nameEn: "Sick leave",
    counting: "calendar_days",
    payTiers: [
      { days: 30, percent: 100 },
      { days: 60, percent: 75 },
      { days: 30, percent: 0 },
    ],
    tierYearBasis: "rolling",
    requiresAttachment: true,
    allowAdvance: false,
  },
  {
    ...base,
    code: "MATERNITY",
    category: "maternity",
    nameAr: "إجازة وضع",
    nameEn: "Maternity leave",
    counting: "calendar_days",
    maxPerRequest: 84,
    requiresAttachment: true,
    eligibility: { gender: "female" },
  },
  {
    ...base,
    code: "PATERNITY",
    category: "paternity",
    nameAr: "إجازة أبوة",
    nameEn: "Paternity leave",
    maxPerRequest: 3,
    requiresAttachment: true,
    eligibility: { gender: "male" },
  },
  {
    ...base,
    code: "MARRIAGE",
    category: "marriage",
    nameAr: "إجازة زواج",
    nameEn: "Marriage leave",
    maxPerRequest: 5,
    requiresAttachment: true,
  },
  {
    ...base,
    code: "BEREAVEMENT",
    category: "bereavement",
    nameAr: "إجازة وفاة",
    nameEn: "Bereavement leave",
    maxPerRequest: 5,
    requiresAttachment: true,
  },
  {
    ...base,
    code: "HAJJ",
    category: "hajj",
    nameAr: "إجازة حج",
    nameEn: "Hajj leave",
    counting: "calendar_days",
    maxPerRequest: 15,
    eligibility: { minServiceMonths: 24, oncePerEmployment: true },
  },
  {
    ...base,
    code: "EXAM",
    category: "exam",
    nameAr: "إجازة امتحان",
    nameEn: "Exam leave",
    requiresAttachment: true,
  },
  {
    ...base,
    code: "IDDAH",
    category: "iddah",
    nameAr: "إجازة عدة",
    nameEn: "Iddah leave",
    counting: "calendar_days",
    eligibility: { gender: "female" },
    active: false,
  },
  {
    ...base,
    code: "UNPAID",
    category: "unpaid",
    nameAr: "إجازة بدون أجر",
    nameEn: "Unpaid leave",
    paidPercent: 0,
  },
  {
    ...base,
    code: "EMERGENCY",
    category: "emergency",
    nameAr: "إجازة اضطرارية",
    nameEn: "Emergency leave",
    active: false,
  },
  {
    ...base,
    code: "COMP",
    category: "compensatory",
    nameAr: "إجازة تعويضية",
    nameEn: "Compensatory leave",
    unit: "hour",
    usesBalance: true,
  },
];

/** Annual leave: 21 days a year, 30 after 5 completed years (Art. 109, VERIFY), accrued monthly. */
export const SAUDI_ANNUAL_STEPS: readonly EntitlementStep[] = [
  { afterYears: 0, days: 21 },
  { afterYears: 5, days: 30 },
];

/** The preset annual-leave policy: monthly accrual, carry everything forward, never expire. */
export const SAUDI_ANNUAL_POLICY = {
  code: "ANNUAL-STD",
  nameAr: "الإجازة السنوية النظامية",
  nameEn: "Standard annual leave",
  accrualMethod: "monthly",
  entitlementSteps: SAUDI_ANNUAL_STEPS,
  carryForwardCap: null,
  carryExpiryMonths: null,
  excessAction: "expire",
  encashmentAllowed: true,
} as const;
