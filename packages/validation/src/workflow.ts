import { z } from "zod";
import { V, checkbox, optionalText, uuid } from "./common";

const comment = z.string().trim().max(1000, { error: V.tooLong });

/** Critical actions take a client-generated idempotency key (API_AND_SERVER_ACTIONS §2.5). */
const idempotencyKey = uuid;

export const approveTaskInput = z.object({
  taskId: uuid,
  comment: comment.optional(),
  idempotencyKey,
});

/** A rejection needs a reason (MODULES O). */
export const rejectTaskInput = z.object({
  taskId: uuid,
  comment: comment.min(1, { error: V.required }),
  idempotencyKey,
});

export const requestChangesInput = z.object({
  taskId: uuid,
  comment: comment.min(1, { error: V.required }),
});

export const reassignTaskInput = z.object({
  taskId: uuid,
  toMembershipId: uuid,
  comment: comment.min(1, { error: V.required }),
});

export const cancelInstanceInput = z.object({ instanceId: uuid, comment: comment.optional() });
export const resubmitInstanceInput = z.object({ instanceId: uuid, comment: comment.optional() });

export const markNotificationsReadInput = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ ids: z.array(uuid).min(1).max(100) }),
]);

// --- Phase 14: delegation (D69), designer, notification preferences (D71) ---------------------

const VW = {
  dateOrder: "errors.validation.dateOrder",
  range: "errors.delegation.tooLong",
  startPast: "errors.delegation.startPast",
} as const;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: V.invalid });
const subjectCode = z.string().regex(/^[a-z_]{2,40}$/, { error: V.invalid });
const list = <T extends z.ZodType>(item: T, max: number) =>
  z.preprocess(
    (v) => (v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : [v]),
    z.array(item).max(max, { error: V.invalid }),
  );

/** A delegation lasts at most a year. */
export const DELEGATION_MAX_DAYS = 366;

export const delegationInput = z
  .object({
    /** Empty: the member's own approvals. Someone else's needs `workflow.admin`. */
    fromMembershipId: z.preprocess((v) => (v === "" ? undefined : v), uuid.optional()),
    toMembershipId: uuid,
    startDate: day,
    endDate: day,
    /** Empty: every request type. */
    subjectTypes: list(subjectCode, 30),
    reason: optionalText(500),
  })
  .refine((v) => v.startDate <= v.endDate, { error: VW.dateOrder, path: ["endDate"] })
  .refine(
    (v) =>
      (Date.parse(`${v.endDate}T00:00:00Z`) - Date.parse(`${v.startDate}T00:00:00Z`)) / 86_400_000 <
      DELEGATION_MAX_DAYS,
    { error: VW.range, path: ["endDate"] },
  );
export type DelegationInput = z.infer<typeof delegationInput>;

export const revokeDelegationInput = z.object({ delegationId: uuid });

export const notificationPreferenceInput = z.object({
  category: z.string().regex(/^[a-z_]{2,40}$/, { error: V.invalid }),
  channel: z.enum(["email", "push"], { error: V.invalid }),
  enabled: checkbox,
});

/** The designer posts its steps and condition as JSON; the DAL checks them against the engine's schema. */
const json = z.string().transform((s, ctx) => {
  try {
    return JSON.parse(s) as unknown;
  } catch {
    ctx.addIssue({ code: "custom", message: V.invalid });
    return z.NEVER;
  }
});

export const definitionFormInput = z.object({
  definitionId: z.preprocess((v) => (v === "" ? undefined : v), uuid.optional()),
  subjectType: subjectCode,
  companyId: z.preprocess((v) => (v === "" || v === undefined ? null : v), uuid.nullable()),
  nameAr: z.string().trim().min(2, { error: V.tooShort }).max(100, { error: V.tooLong }),
  nameEn: z.string().trim().min(2, { error: V.tooShort }).max(100, { error: V.tooLong }),
  priority: z.coerce.number({ error: V.invalid }).int({ error: V.invalid }).min(0, { error: V.invalid }).max(1000, {
    error: V.invalid,
  }),
  condition: json,
  steps: json,
});

export const definitionActiveInput = z.object({ definitionId: uuid, active: checkbox });
