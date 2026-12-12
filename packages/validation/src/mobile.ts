import { z } from "zod";
import { V, uuid } from "./common";
import { isoDate } from "./organization";

/**
 * Inputs of the mobile API (API_AND_SERVER_ACTIONS §5.2) that the web's forms don't share.
 * Everything else the app sends is checked with the same schemas as the web.
 */

/** An Expo push token for this phone (D72; registered by the app, Phase 15). */
export const pushDeviceInput = z.object({
  token: z
    .string({ error: V.required })
    .min(10, { error: V.invalid })
    .max(200, { error: V.invalid })
    .regex(/^(Exponent|Expo)PushToken\[[^\]]+\]$/, { error: V.invalid }),
  platform: z.enum(["ios", "android"], { error: V.invalid }),
  appVersion: z.string().trim().max(40, { error: V.tooLong }).nullish(),
});
export type PushDeviceInput = z.infer<typeof pushDeviceInput>;

/** Up to 62 days of the member's attendance. */
export const MOBILE_DAYS_MAX = 62;
export const mobileDaysQuery = z
  .object({ from: isoDate, to: isoDate })
  .refine((v) => v.from <= v.to, { error: "errors.validation.dateOrder", path: ["to"] })
  .refine(
    (v) => (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000 < MOBILE_DAYS_MAX,
    { error: "errors.validation.range", path: ["to"] },
  );

/** A month of a calendar: YYYY-MM. */
export const mobileMonthQuery = z.object({
  month: z.string({ error: V.required }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: V.invalid }),
});

export const mobilePageQuery = z.object({
  page: z.coerce.number({ error: V.invalid }).int().min(1).max(1000).default(1),
  unreadOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

/** Marks some notifications read (at most 100), or all of them. */
export const mobileReadInput = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ ids: z.array(uuid).min(1).max(100) }),
]);

/** Approve with an optional comment; reject and ask for changes need one. */
export const mobileDecisionInput = z.object({
  comment: z.string().trim().max(1000, { error: V.tooLong }).optional(),
});

/** A pending leave request is withdrawn; an approved one needs a reason to ask for cancellation. */
export const mobileLeaveCancelInput = z.object({
  reason: z.string().trim().min(1, { error: V.required }).max(1000, { error: V.tooLong }).optional(),
});
