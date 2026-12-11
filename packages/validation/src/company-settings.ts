import { z } from "zod";
import { uuid, V } from "./common";
import { isoDate, VO } from "./organization";

/**
 * Company settings (MODULES B, DATABASE §3.4 `company_setting_version`): one effective-dated
 * JSON document per area, validated here. Each area records its `schema_version`; a change to
 * a schema adds a new version with a migration of the stored documents.
 *
 * The defaults are the Saudi presets of CALCULATIONS.md. Values marked VERIFY there stay
 * unconfirmed until the legal review (PRD Q5); the settings screens say so.
 */
export const SETTINGS_AREAS = ["general", "payroll", "attendance", "leave"] as const;
export type SettingsArea = (typeof SETTINGS_AREAS)[number];

/** The module (plan feature) an area configures. `general` belongs to the organization module. */
export const SETTINGS_AREA_FEATURE = {
  general: "organization",
  payroll: "payroll",
  attendance: "attendance",
  leave: "leave",
} as const satisfies Record<SettingsArea, string>;

export const SETTINGS_SCHEMA_VERSION = 1;

/**
 * The first version of every area starts here ("from the beginning"), so imported history
 * before the company was created in Dm HR is covered too.
 */
export const SETTINGS_EPOCH = "2000-01-01";

const int = (min: number, max: number) =>
  z.coerce.number({ error: V.invalid }).int({ error: V.invalid }).min(min, { error: VO.range }).max(max, {
    error: VO.range,
  });
const decimal = (min: number, max: number, step: number) =>
  z.coerce
    .number({ error: V.invalid })
    .min(min, { error: VO.range })
    .max(max, { error: VO.range })
    .refine((v) => Math.abs(Math.round(v / step) * step - v) < 1e-9, { error: V.invalid });
const flag = z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean());

/** General: the reporting-line depth for managers (MODULES N, PERMISSIONS §2). */
export const generalSettings = z.object({
  reportingLineDepth: z.enum(["DIRECT", "ALL"], { error: V.invalid }),
});

/** Payroll: CALCULATIONS §3 (rates, proration), §5.2 (overtime pay), §10 #20 (deduction caps). */
export const payrollSettings = z
  .object({
    prorationMethod: z.enum(["CALENDAR_DAYS", "THIRTY_DAY"], { error: V.invalid }),
    dailyRateDivisor: z.enum(["THIRTY", "CALENDAR_DAYS", "WORKING_DAYS"], { error: V.invalid }),
    standardDailyHours: decimal(1, 24, 0.25),
    /** Total deductions as a share of the wage (Art. 92, VERIFY). */
    deductionCapPercent: int(1, 100),
    /** Loan recovery as a share of the wage (Art. 92, VERIFY). */
    loanRecoveryCapPercent: int(0, 100),
    /** ART_107: a × hourly(fixed gross) + b × hourly(basic). MULTIPLIER: m × hourly(base). */
    overtimeMode: z.enum(["ART_107", "MULTIPLIER"], { error: V.invalid }),
    overtimeGrossFactor: decimal(0, 5, 0.05),
    overtimeBasicFactor: decimal(0, 5, 0.05),
    overtimeMultiplier: decimal(1, 5, 0.05),
    overtimeBase: z.enum(["BASIC", "FIXED_GROSS"], { error: V.invalid }),
    /** Optional separate multiplier for rest days and public holidays (MULTIPLIER mode). */
    overtimeRestDayMultiplier: z.preprocess(
      (v) => (v === "" || v === undefined ? null : v),
      decimal(1, 5, 0.05).nullable(),
    ),
    /** Time off in lieu of overtime pay, with the employee's agreement (2025 amendments, VERIFY). */
    timeOffInLieuAllowed: flag,
    /** When employees see their payslips: when the run is locked, or when it is marked paid (MODULES J). */
    payslipPublish: z.enum(["ON_LOCK", "ON_PAID"], { error: V.invalid }).default("ON_LOCK"),
    /** Days an employee who has left keeps self-service to payslips and settlement documents (MODULES L). */
    exitedAccessDays: int(0, 3650).default(90),
  })
  .refine((s) => s.loanRecoveryCapPercent <= s.deductionCapPercent, {
    error: VO.range,
    path: ["loanRecoveryCapPercent"],
  });

export const ATTENDANCE_METHODS = ["web", "mobile_gps", "qr_kiosk"] as const;

/** Attendance: CALCULATIONS §4 (grace, breaks, geofence, QR) and §5.1 (what counts as overtime). */
export const attendanceSettings = z.object({
  allowedMethods: z
    .array(z.enum(ATTENDANCE_METHODS, { error: V.invalid }), { error: V.required })
    .min(1, { error: V.required })
    .transform((m) => [...new Set(m)]),
  graceMinutes: int(0, 120),
  graceMode: z.enum(["THRESHOLD", "DEDUCTIBLE"], { error: V.invalid }),
  earlyCheckInCountsAsOvertime: flag,
  breakMode: z.enum(["SCHEDULED", "PUNCHED"], { error: V.invalid }),
  overtimeMinimumMinutes: int(0, 240),
  overtimeRequiresApproval: flag,
  /** A check-in outside the geofence: refused, or accepted with a flag for approval. */
  outOfFence: z.enum(["REJECT", "FLAG"], { error: V.invalid }),
  /** A check-in from a device reporting a mock location (Android). */
  mockLocation: z.enum(["REJECT", "FLAG"], { error: V.invalid }),
  /** A second punch within this many minutes of the last one is ignored as a duplicate. */
  duplicatePunchWindowMinutes: int(0, 60),
});

/** Leave: CALCULATIONS §6.1 (leave year, negative balances). Leave types and policies are Phase 10. */
export const leaveSettings = z
  .object({
    leaveYear: z.enum(["SERVICE_YEAR", "CALENDAR_YEAR"], { error: V.invalid }),
    allowNegativeBalance: flag,
    negativeBalanceLimitDays: int(0, 60),
  })
  .transform((s) => (s.allowNegativeBalance ? s : { ...s, negativeBalanceLimitDays: 0 }));

export const SETTINGS_SCHEMAS = {
  general: generalSettings,
  payroll: payrollSettings,
  attendance: attendanceSettings,
  leave: leaveSettings,
} as const;

export type GeneralSettings = z.infer<typeof generalSettings>;
export type PayrollSettings = z.infer<typeof payrollSettings>;
export type AttendanceSettings = z.infer<typeof attendanceSettings>;
export type LeaveSettings = z.infer<typeof leaveSettings>;
export type SettingsOf<A extends SettingsArea> = z.infer<(typeof SETTINGS_SCHEMAS)[A]>;

/** Saudi presets (CALCULATIONS.md). Every new company starts with these, from SETTINGS_EPOCH. */
export const SETTINGS_DEFAULTS: { [A in SettingsArea]: SettingsOf<A> } = {
  general: { reportingLineDepth: "DIRECT" },
  payroll: {
    prorationMethod: "CALENDAR_DAYS",
    dailyRateDivisor: "THIRTY",
    standardDailyHours: 8,
    deductionCapPercent: 50,
    loanRecoveryCapPercent: 10,
    overtimeMode: "ART_107",
    overtimeGrossFactor: 1,
    overtimeBasicFactor: 0.5,
    overtimeMultiplier: 1.5,
    overtimeBase: "BASIC",
    overtimeRestDayMultiplier: null,
    timeOffInLieuAllowed: true,
    payslipPublish: "ON_LOCK",
    exitedAccessDays: 90,
  },
  attendance: {
    allowedMethods: ["mobile_gps", "qr_kiosk"],
    graceMinutes: 10,
    graceMode: "THRESHOLD",
    earlyCheckInCountsAsOvertime: false,
    breakMode: "SCHEDULED",
    overtimeMinimumMinutes: 30,
    overtimeRequiresApproval: true,
    outOfFence: "REJECT",
    mockLocation: "REJECT",
    duplicatePunchWindowMinutes: 2,
  },
  leave: { leaveYear: "SERVICE_YEAR", allowNegativeBalance: false, negativeBalanceLimitDays: 0 },
};

/** Fields whose preset value is still marked VERIFY in CALCULATIONS §10. */
export const SETTINGS_VERIFY: { [A in SettingsArea]: readonly string[] } = {
  general: [],
  payroll: [
    "deductionCapPercent",
    "loanRecoveryCapPercent",
    "overtimeMode",
    "overtimeBasicFactor",
    "timeOffInLieuAllowed",
  ],
  attendance: [],
  leave: [],
};

/** A new version of one area, effective from a date (today or later; earlier versions are history). */
export const settingsVersionInput = z.object({
  companyId: uuid,
  area: z.enum(SETTINGS_AREAS, { error: V.invalid }),
  effectiveFrom: isoDate,
  settings: z.record(z.string(), z.unknown()),
});
export type SettingsVersionInput = z.infer<typeof settingsVersionInput>;

export const deleteSettingsVersionInput = z.object({ versionId: uuid });

/** Parses one area's document. Throws a ZodError with field paths for the form. */
export function parseSettings<A extends SettingsArea>(area: A, value: unknown): SettingsOf<A> {
  return SETTINGS_SCHEMAS[area].parse(value) as SettingsOf<A>;
}
