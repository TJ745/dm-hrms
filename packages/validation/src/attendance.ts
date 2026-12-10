import { normalizeShift, SHIFT_TYPES } from "@dmhr/business-logic";
import { z } from "zod";
import { uuid, V } from "./common";
import { isoDate, nameAr, nameEn, orgCode, VO } from "./organization";

/** Phase 9 error keys (errors.validation.*). */
export const VA = {
  clock: "errors.validation.clock",
  rotationDays: "errors.validation.rotationDays",
  weekly: "errors.validation.weekly",
  scheduleKind: "errors.validation.scheduleKind",
  employees: "errors.validation.employees",
  correctionEvents: "errors.validation.correctionEvents",
  location: "errors.validation.location",
} as const;

const text = (max: number) =>
  z.string({ error: V.required }).trim().min(1, { error: V.required }).max(max, { error: V.tooLong });
/** Empty form fields become null. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v), schema.nullable());
const int = (min: number, max: number) =>
  z.coerce.number({ error: V.invalid }).int({ error: V.invalid }).min(min, { error: VO.range }).max(max, {
    error: VO.range,
  });
const expectedVersion = z.coerce.number().int().positive().optional();
/** A checkbox: "on", "true" or true; absent is false. */
const flag = z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean());

/** A clock time "HH:MM" (24-hour). */
export const clock = z
  .string({ error: V.required })
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, { error: VA.clock });

/**
 * Repeating form rows (`segments.0.start`, `segments.1.start` …) arrive as an object keyed by
 * index; rows left entirely blank are dropped.
 */
function toRows(value: unknown): unknown {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? Object.entries(value as Record<string, unknown>)
          .filter(([k]) => /^\d+$/.test(k))
          .sort(([a], [b]) => Number(a) - Number(b))
          .map(([, v]) => v)
      : [];
  return list.filter(
    (row) =>
      row !== null &&
      typeof row === "object" &&
      Object.entries(row as Record<string, unknown>).some(
        ([k, v]) => k !== "paid" && k !== "nextDay" && typeof v === "string" && v.trim() !== "",
      ),
  );
}
const rows = <T extends z.ZodType>(schema: T, min: number, max: number, error: string) =>
  z.preprocess(toRows, z.array(schema).min(min, { error }).max(max, { error }));

// --- Shifts (MODULES H) ---------------------------------------------------------------------

export const shiftType = z.enum(SHIFT_TYPES, { error: V.invalid });
const graceMode = z.enum(["threshold", "deductible"], { error: V.invalid });
/** "", "yes", "no": the company setting, or this shift's own choice. */
const tristate = z.preprocess((v) => (v === "yes" ? true : v === "no" ? false : null), z.boolean().nullable());

/** A shift's times and rules (one version). The shape per type is checked by normalizeShift. */
const definitionFields = {
  segments: rows(z.object({ start: clock, end: clock }), 1, 4, VO.range),
  breaks: rows(z.object({ minutes: int(5, 240), paid: flag, start: optional(clock) }), 0, 3, VO.range),
  /** Null: the company's attendance settings on the work date. */
  graceLateMin: optional(int(0, 120)),
  graceEarlyMin: optional(int(0, 120)),
  graceMode: optional(graceMode),
  minOvertimeMin: optional(int(0, 240)),
  earlyCheckinCounts: tristate,
};

/** Checks the definition against the shift type; errors land on the segments or the breaks. */
export function checkShiftDefinition(
  def: {
    type: (typeof SHIFT_TYPES)[number];
    segments: { start: string; end: string }[];
    breaks: { minutes: number; paid: boolean; start: string | null }[];
  },
  ctx: z.RefinementCtx,
) {
  const result = normalizeShift(def);
  if (result.ok) return;
  const path =
    result.error === "errors.shifts.breakOutside" || result.error === "errors.shifts.breaksTooLong"
      ? "breaks"
      : "segments";
  ctx.addIssue({ code: "custom", message: result.error, path: [path] });
}

export const shiftCreateInput = z
  .object({
    companyId: uuid,
    code: orgCode,
    nameAr,
    nameEn,
    type: shiftType,
    /** The first version's start: the shift has no times before it. */
    effectiveFrom: isoDate,
    ...definitionFields,
  })
  .superRefine(checkShiftDefinition);
export type ShiftCreateInput = z.infer<typeof shiftCreateInput>;

export const shiftUpdateInput = z.object({
  shiftId: uuid,
  expectedVersion,
  nameAr,
  nameEn,
  active: flag,
});
export type ShiftUpdateInput = z.infer<typeof shiftUpdateInput>;

/** New times or rules from a date (the type stays; the server checks the shape against it). */
export const shiftVersionInput = z.object({
  shiftId: uuid,
  effectiveFrom: isoDate,
  ...definitionFields,
});
export type ShiftVersionInput = z.infer<typeof shiftVersionInput>;

export const shiftVersionIdInput = z.object({ versionId: uuid });

// --- Rotation patterns ----------------------------------------------------------------------

export const ROTATION_MAX_DAYS = 62;

/** One entry per day of the cycle: a shift, or "" for a rest day. */
const cycleDay = z.preprocess((v) => (v === "" || v === undefined ? null : v), uuid.nullable());

export const rotationInput = z
  .object({
    rotationId: uuid.optional(),
    expectedVersion,
    companyId: uuid,
    code: orgCode,
    nameAr,
    nameEn,
    days: z.array(cycleDay).min(1, { error: VA.rotationDays }).max(ROTATION_MAX_DAYS, { error: VA.rotationDays }),
    active: flag,
  })
  .refine((r) => r.days.some((d) => d !== null), { error: VA.rotationDays, path: ["days"] });
export type RotationInput = z.infer<typeof rotationInput>;

// --- Schedule assignments -------------------------------------------------------------------

export const SCHEDULE_LAYERS = ["base", "seasonal"] as const;
export const SCHEDULE_ASSIGN_MAX = 500;

/** Who a schedule is for: chosen employees, or everyone placed in a branch or department today. */
export const ASSIGN_TARGETS = ["employees", "branch", "department"] as const;

export const scheduleAssignInput = z
  .object({
    target: z.enum(ASSIGN_TARGETS, { error: V.invalid }),
    employeeIds: z
      .array(uuid)
      .max(SCHEDULE_ASSIGN_MAX, { error: VA.employees })
      .default([])
      .transform((ids) => [...new Set(ids)]),
    branchId: optional(uuid),
    departmentId: optional(uuid),
    companyId: uuid,
    layer: z.enum(SCHEDULE_LAYERS, { error: V.invalid }),
    effectiveFrom: isoDate,
    /** The last day (inclusive); empty is open-ended. Seasonal schedules need one. */
    lastDay: optional(isoDate),
    kind: z.enum(["fixed_shift", "weekly", "rotation"], { error: V.invalid }),
    shiftId: optional(uuid),
    /** weekly: seven entries, Sunday first; "" is a rest day. */
    weekly: z.array(cycleDay).optional(),
    rotationId: optional(uuid),
    rotationAnchorDate: optional(isoDate),
    label: optional(text(80)),
  })
  .superRefine((a, ctx) => {
    if (a.target === "employees" && a.employeeIds.length === 0)
      ctx.addIssue({ code: "custom", message: VA.employees, path: ["employeeIds"] });
    if (a.target === "branch" && !a.branchId) ctx.addIssue({ code: "custom", message: V.required, path: ["branchId"] });
    if (a.target === "department" && !a.departmentId)
      ctx.addIssue({ code: "custom", message: V.required, path: ["departmentId"] });
    if (a.lastDay !== null && a.lastDay < a.effectiveFrom)
      ctx.addIssue({ code: "custom", message: VO.dateOrder, path: ["lastDay"] });
    if (a.layer === "seasonal" && a.lastDay === null)
      ctx.addIssue({ code: "custom", message: V.required, path: ["lastDay"] });
    if (a.kind === "fixed_shift" && !a.shiftId)
      ctx.addIssue({ code: "custom", message: V.required, path: ["shiftId"] });
    if (a.kind === "weekly" && (a.weekly?.length !== 7 || a.weekly.every((d) => d === null)))
      ctx.addIssue({ code: "custom", message: VA.weekly, path: ["weekly"] });
    if (a.kind === "rotation") {
      if (!a.rotationId) ctx.addIssue({ code: "custom", message: V.required, path: ["rotationId"] });
      if (!a.rotationAnchorDate) ctx.addIssue({ code: "custom", message: V.required, path: ["rotationAnchorDate"] });
    }
  })
  .transform((a) => ({
    ...a,
    shiftId: a.kind === "fixed_shift" ? a.shiftId : null,
    weekly: a.kind === "weekly" ? (a.weekly ?? null) : null,
    rotationId: a.kind === "rotation" ? a.rotationId : null,
    rotationAnchorDate: a.kind === "rotation" ? a.rotationAnchorDate : null,
  }));
export type ScheduleAssignInput = z.infer<typeof scheduleAssignInput>;

/** Ends an assignment early: its new last day (inclusive). */
export const scheduleEndInput = z.object({ assignmentId: uuid, lastDay: isoDate });
export const scheduleIdInput = z.object({ assignmentId: uuid });

export const scheduleOverrideInput = z.object({
  employeeId: uuid,
  date: isoDate,
  /** Empty: a rest day. */
  shiftId: optional(uuid),
  reason: text(500),
});
export type ScheduleOverrideInput = z.infer<typeof scheduleOverrideInput>;
export const overrideIdInput = z.object({ overrideId: uuid });

export const attendanceBranchInput = z.object({ employeeId: uuid, branchId: uuid });
export const attendanceBranchIdInput = z.object({ attendanceBranchId: uuid });

// --- Punches (MODULES G, CALCULATIONS §4.2) ---------------------------------------------------

export const PUNCH_TYPES = ["check_in", "check_out", "break_start", "break_end"] as const;
export const punchType = z.enum(PUNCH_TYPES, { error: V.invalid });

const latitude = z.coerce
  .number({ error: VA.location })
  .min(-90, { error: VA.location })
  .max(90, { error: VA.location });
const longitude = z.coerce
  .number({ error: VA.location })
  .min(-180, { error: VA.location })
  .max(180, { error: VA.location });

/**
 * A punch from a device: the browser (web) or, from Phase 15, the mobile app (GPS or a kiosk QR
 * scan). The server's clock decides the time; the device's is kept for reference.
 */
export const punchInput = z
  .object({
    type: punchType,
    latitude: optional(latitude),
    longitude: optional(longitude),
    accuracyM: optional(z.coerce.number({ error: VA.location }).min(0, { error: VA.location }).max(100_000)),
    /** Android reports a mock location provider. */
    mockLocation: flag,
    deviceTime: optional(z.iso.datetime({ offset: true, error: V.invalid })),
    deviceId: optional(text(120)),
    /** A scanned kiosk token (qr method). */
    qrToken: optional(text(200)),
  })
  .refine((p) => (p.latitude === null) === (p.longitude === null), { error: VA.location, path: ["latitude"] });
export type PunchInput = z.infer<typeof punchInput>;

/** HR enters a punch by hand, with a reason (MODULES G "manual attendance"). */
export const manualPunchInput = z.object({
  employeeId: uuid,
  workDate: isoDate,
  type: punchType,
  time: clock,
  /** The time is on the next calendar day (a night shift's check-out). */
  nextDay: flag,
  note: text(500),
});
export type ManualPunchInput = z.infer<typeof manualPunchInput>;

export const voidPunchInput = z.object({ eventId: uuid, reason: text(500) });

/** A flagged punch: accepted (it counts), or rejected (voided with the reason). */
export const reviewPunchInput = z
  .object({
    eventId: uuid,
    decision: z.enum(["accept", "reject"], { error: V.invalid }),
    reason: optional(text(500)),
  })
  .refine((r) => r.decision === "accept" || r.reason !== null, { error: V.required, path: ["reason"] });

// --- Corrections ----------------------------------------------------------------------------

export const correctionEvent = z.object({ type: punchType, time: clock, nextDay: flag });

/** The day's punches as they should be, and why (MODULES G "correction request"). */
export const correctionInput = z.object({
  workDate: isoDate,
  events: rows(correctionEvent, 1, 12, VA.correctionEvents),
  reason: text(1000),
  /** An uploaded supporting file (pending upload, verified by the server). */
  attachmentFileId: optional(uuid),
});
export type CorrectionInput = z.infer<typeof correctionInput>;

/** Evidence for a correction: a PDF, JPG or PNG up to 20 MB, like documents (D47). The server checks the bytes. */
export const correctionUploadInput = z.object({
  fileName: text(200),
  contentType: z.enum(["application/pdf", "image/jpeg", "image/png"], { error: V.invalid }),
  size: z.coerce
    .number()
    .int()
    .min(1, { error: V.invalid })
    .max(20 * 1024 * 1024, { error: V.invalid }),
});
export const correctionIdInput = z.object({ correctionId: uuid });

// --- Overtime (CALCULATIONS §5.1, D50) ----------------------------------------------------------

/** Pay, or time off in lieu credited as compensatory-leave hours: the employee's choice (D52). */
export const OVERTIME_COMPENSATION = z.enum(["pay", "time_off"], { error: V.invalid });

/** Asked for ahead of a day (pre-approval). Without employeeId, for oneself. */
export const overtimeRequestInput = z.object({
  employeeId: uuid.optional(),
  workDate: isoDate,
  minutes: int(15, 720),
  reason: text(500),
  compensation: OVERTIME_COMPENSATION.default("pay"),
});
export type OvertimeRequestInput = z.infer<typeof overtimeRequestInput>;

/** Sends a calculated overtime record for approval. */
export const overtimeSubmitInput = z.object({
  overtimeId: uuid,
  reason: optional(text(500)),
  compensation: OVERTIME_COMPENSATION.default("pay"),
});

// --- Page queries ------------------------------------------------------------------------------

const page = z.coerce.number().int().min(1).max(10_000).catch(1).default(1);
const queryDate = optional(isoDate).catch(null);
const queryId = optional(uuid).catch(null);

/** The daily board: a date (default today), where, and which status. */
export const boardQuery = z.object({
  date: queryDate,
  companyId: queryId,
  branchId: queryId,
  departmentId: queryId,
  status: optional(
    z.enum(["present", "late", "partial", "absent", "incomplete", "not_in", "rest_day", "holiday", "unscheduled"]),
  ).catch(null),
  page,
});

/** The schedule grid: a week or a month from a date. */
export const scheduleQuery = z.object({
  from: queryDate,
  span: z.enum(["week", "month"]).catch("week").default("week"),
  companyId: queryId,
  branchId: queryId,
  departmentId: queryId,
  page,
});

/** A month of days (an employee's attendance, or one's own): YYYY-MM. */
export const monthQuery = z.object({
  month: optional(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)).catch(null),
});

/** Overtime records: a month and a status. */
export const overtimeQuery = z.object({
  month: optional(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)).catch(null),
  status: optional(z.enum(["pending", "approved", "rejected"])).catch(null),
});
