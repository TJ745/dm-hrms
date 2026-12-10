import { LEAVE_CATEGORIES } from "@dmhr/business-logic";
import { z } from "zod";
import { uuid, V } from "./common";
import { IMPORT_MAX_BYTES, IMPORT_TYPE, VE } from "./employees";
import { isoDate, nameAr, nameEn, orgCode, VO } from "./organization";

/** Phase 10 error keys (errors.validation.*). */
export const VL = {
  steps: "errors.validation.leaveSteps",
  tiers: "errors.validation.leaveTiers",
  dateOrder: "errors.validation.dateOrder",
  amount: "errors.validation.leaveAmount",
  target: "errors.validation.leaveTarget",
} as const;

const text = (max: number) =>
  z.string({ error: V.required }).trim().min(1, { error: V.required }).max(max, { error: V.tooLong });
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v), schema.nullable());
const int = (min: number, max: number) =>
  z.coerce.number({ error: V.invalid }).int({ error: V.invalid }).min(min, { error: VO.range }).max(max, {
    error: VO.range,
  });
/** Days with up to two decimals (entitlements, caps, limits). */
const days = (min: number, max: number) =>
  z.coerce
    .number({ error: V.invalid })
    .min(min, { error: VO.range })
    .max(max, { error: VO.range })
    .refine((n) => Math.round(n * 100) === n * 100, { error: V.invalid });
const expectedVersion = z.coerce.number().int().positive().optional();
const flag = z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean());

/** Repeating form rows (`steps.0.days` …) arrive keyed by index; blank rows are dropped. */
function toRows(value: unknown): unknown {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  return Object.keys(value)
    .filter((k) => /^\d+$/.test(k))
    .sort((a, b) => Number(a) - Number(b))
    .map((k) => (value as Record<string, unknown>)[k])
    .filter(
      (row) =>
        row &&
        typeof row === "object" &&
        Object.values(row as Record<string, unknown>).some(
          (v) => v !== undefined && v !== null && String(v).trim() !== "",
        ),
    );
}

// --- Leave types (MODULES I) ---------------------------------------------------------------------

export { LEAVE_CATEGORIES };
export const LEAVE_UNITS = ["day", "half_day", "hour"] as const;
export const LEAVE_COUNTINGS = ["working_days", "calendar_days"] as const;
export const TIER_YEAR_BASES = ["rolling", "service", "calendar"] as const;

const tierRow = z.object({ days: int(1, 365), percent: int(0, 100) });

const typeFields = {
  nameAr,
  nameEn,
  unit: z.enum(LEAVE_UNITS, { error: V.invalid }),
  counting: z.enum(LEAVE_COUNTINGS, { error: V.invalid }),
  paidPercent: int(0, 100),
  /** Sick-pay tiers; empty means one rate (`paidPercent`) for every day. */
  tiers: z.preprocess(toRows, z.array(tierRow).max(6, { error: VL.tiers })),
  tierYearBasis: optional(z.enum(TIER_YEAR_BASES, { error: V.invalid })),
  usesBalance: flag,
  requiresAttachment: flag,
  allowAdvance: flag,
  maxPerRequest: optional(days(0.5, 366)),
  maxPerYear: optional(days(0.5, 366)),
  minServiceMonths: optional(int(0, 600)),
  gender: optional(z.enum(["male", "female"], { error: V.invalid })),
  oncePerEmployment: flag,
};

const tiersNeedYear = (t: { tiers: unknown[]; tierYearBasis: string | null }) =>
  t.tiers.length === 0 || t.tierYearBasis !== null;

export const leaveTypeCreateInput = z
  .object({
    companyId: uuid,
    code: orgCode,
    category: z.enum(LEAVE_CATEGORIES, { error: V.invalid }),
    ...typeFields,
  })
  .refine(tiersNeedYear, { error: V.required, path: ["tierYearBasis"] });
export type LeaveTypeCreateInput = z.infer<typeof leaveTypeCreateInput>;

export const leaveTypeUpdateInput = z
  .object({ leaveTypeId: uuid, expectedVersion, active: flag, ...typeFields })
  .refine(tiersNeedYear, { error: V.required, path: ["tierYearBasis"] });
export type LeaveTypeUpdateInput = z.infer<typeof leaveTypeUpdateInput>;

// --- Policies (CALCULATIONS §6.1–6.2) ------------------------------------------------------------

export const ACCRUAL_METHODS = ["monthly", "anniversary", "upfront", "none"] as const;
export const EXCESS_ACTIONS = ["expire", "encash"] as const;

const stepRow = z.object({ afterYears: int(0, 50), days: days(0, 366) });

const versionFields = {
  effectiveFrom: isoDate,
  accrualMethod: z.enum(ACCRUAL_METHODS, { error: V.invalid }),
  steps: z.preprocess(
    toRows,
    z
      .array(stepRow)
      .min(1, { error: VL.steps })
      .max(10, { error: VL.steps })
      .refine((rows) => rows.some((r) => r.afterYears === 0), { error: VL.steps })
      .refine((rows) => new Set(rows.map((r) => r.afterYears)).size === rows.length, { error: VL.steps }),
  ),
  carryForwardCap: optional(days(0, 366)),
  carryExpiryMonths: optional(int(1, 60)),
  excessAction: z.enum(EXCESS_ACTIONS, { error: V.invalid }),
  encashmentAllowed: flag,
};

export const leavePolicyCreateInput = z.object({
  companyId: uuid,
  leaveTypeId: uuid,
  code: orgCode,
  nameAr,
  nameEn,
  ...versionFields,
});
export type LeavePolicyCreateInput = z.infer<typeof leavePolicyCreateInput>;

export const leavePolicyVersionInput = z.object({ policyId: uuid, ...versionFields });
export type LeavePolicyVersionInput = z.infer<typeof leavePolicyVersionInput>;

export const leavePolicyUpdateInput = z.object({ policyId: uuid, expectedVersion, nameAr, nameEn, active: flag });
export const leavePolicyVersionIdInput = z.object({ versionId: uuid });

export const POLICY_TARGETS = ["company", "branch", "grade", "category", "employee"] as const;

export const policyAssignInput = z
  .object({
    policyId: uuid,
    targetType: z.enum(POLICY_TARGETS, { error: V.invalid }),
    targetId: optional(uuid),
    priority: int(0, 100).default(0),
    effectiveFrom: isoDate,
    effectiveTo: optional(isoDate),
  })
  .refine((a) => a.targetType === "company" || a.targetId !== null, { error: VL.target, path: ["targetId"] })
  .refine((a) => a.effectiveTo === null || a.effectiveTo > a.effectiveFrom, {
    error: VL.dateOrder,
    path: ["effectiveTo"],
  });
export type PolicyAssignInput = z.infer<typeof policyAssignInput>;
export const policyAssignmentIdInput = z.object({ assignmentId: uuid });

// --- Requests (MODULES I "Applications") ---------------------------------------------------------

export const leaveRequestInput = z
  .object({
    /** Absent: for oneself. Present: on behalf of an employee (leave.request.onbehalf). */
    employeeId: uuid.optional(),
    leaveTypeId: uuid,
    startDate: isoDate,
    endDate: isoDate,
    startHalf: flag,
    endHalf: flag,
    /** Hourly types only (compensatory leave). */
    hours: optional(
      z.coerce
        .number({ error: V.invalid })
        .min(0.25, { error: VO.range })
        .max(24, { error: VO.range })
        .refine((n) => Math.round(n * 4) === n * 4, { error: V.invalid }),
    ),
    reason: optional(text(1000)),
    contact: optional(text(200)),
    delegateEmployeeId: optional(uuid),
    attachmentFileId: optional(uuid),
  })
  .refine((r) => r.endDate >= r.startDate, { error: VL.dateOrder, path: ["endDate"] });
export type LeaveRequestInput = z.infer<typeof leaveRequestInput>;

/** An attachment (a medical certificate…): PDF, JPG or PNG up to 20 MB, like documents (D47). */
export const leaveUploadInput = z.object({
  employeeId: uuid.optional(),
  fileName: text(200),
  contentType: z.enum(["application/pdf", "image/jpeg", "image/png"], { error: V.invalid }),
  size: z.coerce
    .number()
    .int()
    .min(1, { error: V.invalid })
    .max(20 * 1024 * 1024, { error: V.invalid }),
});

export const leaveRequestIdInput = z.object({ requestId: uuid });

/** Cancelling approved leave that hasn't started: a request to the manager (D53). */
export const leaveCancellationInput = z.object({ requestId: uuid, reason: text(1000) });

/** HR, once leave has started (D53): cut it short to a new last day, or cancel what's left. */
export const leaveChangeInput = z.object({
  requestId: uuid,
  /** The new last day; empty cancels the whole leave. */
  lastDay: optional(isoDate),
  reason: text(1000),
});

// --- Balances --------------------------------------------------------------------------------

/** A manual adjustment (MODULES I): plus or minus, with a reason; audited. */
export const balanceAdjustInput = z.object({
  employeeId: uuid,
  leaveTypeId: uuid,
  amount: z.coerce
    .number({ error: V.invalid })
    .min(-366, { error: VO.range })
    .max(366, { error: VO.range })
    .refine((n) => n !== 0 && Math.round(n * 10_000) === n * 10_000, { error: VL.amount }),
  date: optional(isoDate),
  note: text(1000),
});
export type BalanceAdjustInput = z.infer<typeof balanceAdjustInput>;

/** Opening balances from the Excel template (employee_number, leave_type_code, balance). */
export const openingImportUploadInput = z.object({
  fileName: text(200),
  contentType: z.literal(IMPORT_TYPE, { error: VE.importType }),
  size: z.coerce.number().int().min(1, { error: V.invalid }).max(IMPORT_MAX_BYTES, { error: VE.importSize }),
});
/** `asOf`: the balances are what employees have at the start of this day; accrual runs from it. */
export const openingImportInput = z.object({ companyId: uuid, fileId: uuid, asOf: isoDate });
export const openingCommitInput = z.object({ batchId: uuid });

// --- Page queries ------------------------------------------------------------------------------

const page = z.coerce.number().int().min(1).max(10_000).catch(1).default(1);
const queryDate = optional(isoDate).catch(null);
const queryId = optional(uuid).catch(null);

export const LEAVE_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;

export const leaveListQuery = z.object({
  status: optional(z.enum(LEAVE_STATUSES)).catch(null),
  leaveTypeId: queryId,
  companyId: queryId,
  branchId: queryId,
  departmentId: queryId,
  from: queryDate,
  to: queryDate,
  page,
});

export const leaveCalendarQuery = z.object({
  month: optional(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)).catch(null),
  companyId: queryId,
  branchId: queryId,
  departmentId: queryId,
  page,
});

export const leaveYearQuery = z.object({ year: optional(isoDate).catch(null) });
