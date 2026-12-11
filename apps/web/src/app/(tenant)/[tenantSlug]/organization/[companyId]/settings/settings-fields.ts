import type { SettingsArea } from "@dmhr/validation";

// Shared by the settings page (a Server Component) and its form (a Client Component). It lives
// outside the "use client" file: a server import of a constant from that file gets a client
// reference, not the value.

/** How each setting is edited. Labels and option names live in organization.settings.*. */
type Spec =
  | { key: string; kind: "enum"; options: readonly string[] }
  | { key: string; kind: "number"; step?: string; optional?: boolean }
  | { key: string; kind: "flag" }
  | { key: string; kind: "multi"; options: readonly string[] };

export const SETTINGS_FIELDS: Record<SettingsArea, Spec[]> = {
  general: [{ key: "reportingLineDepth", kind: "enum", options: ["DIRECT", "ALL"] }],
  payroll: [
    { key: "prorationMethod", kind: "enum", options: ["CALENDAR_DAYS", "THIRTY_DAY"] },
    { key: "dailyRateDivisor", kind: "enum", options: ["THIRTY", "CALENDAR_DAYS", "WORKING_DAYS"] },
    { key: "standardDailyHours", kind: "number", step: "0.25" },
    { key: "deductionCapPercent", kind: "number" },
    { key: "loanRecoveryCapPercent", kind: "number" },
    { key: "overtimeMode", kind: "enum", options: ["ART_107", "MULTIPLIER"] },
    { key: "overtimeGrossFactor", kind: "number", step: "0.05" },
    { key: "overtimeBasicFactor", kind: "number", step: "0.05" },
    { key: "overtimeMultiplier", kind: "number", step: "0.05" },
    { key: "overtimeBase", kind: "enum", options: ["BASIC", "FIXED_GROSS"] },
    { key: "overtimeRestDayMultiplier", kind: "number", step: "0.05", optional: true },
    { key: "timeOffInLieuAllowed", kind: "flag" },
    { key: "payslipPublish", kind: "enum", options: ["ON_LOCK", "ON_PAID"] },
    { key: "exitedAccessDays", kind: "number" },
  ],
  attendance: [
    { key: "allowedMethods", kind: "multi", options: ["web", "mobile_gps", "qr_kiosk"] },
    { key: "graceMinutes", kind: "number" },
    { key: "graceMode", kind: "enum", options: ["THRESHOLD", "DEDUCTIBLE"] },
    { key: "earlyCheckInCountsAsOvertime", kind: "flag" },
    { key: "breakMode", kind: "enum", options: ["SCHEDULED", "PUNCHED"] },
    { key: "overtimeMinimumMinutes", kind: "number" },
    { key: "overtimeRequiresApproval", kind: "flag" },
    { key: "outOfFence", kind: "enum", options: ["REJECT", "FLAG"] },
    { key: "mockLocation", kind: "enum", options: ["REJECT", "FLAG"] },
    { key: "duplicatePunchWindowMinutes", kind: "number" },
  ],
  leave: [
    { key: "leaveYear", kind: "enum", options: ["SERVICE_YEAR", "CALENDAR_YEAR"] },
    { key: "allowNegativeBalance", kind: "flag" },
    { key: "negativeBalanceLimitDays", kind: "number" },
  ],
};
