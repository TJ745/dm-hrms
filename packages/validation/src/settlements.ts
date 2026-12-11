import { z } from "zod";
import { uuid, V } from "./common";
import { EXIT_TYPES } from "./employees";
import { isoDate, nameAr, nameEn, VO } from "./organization";
import { moneyAmount } from "./payroll";

/** Phase 12 error keys (errors.validation.*). */
export const VS = {
  factors: "errors.validation.eosFactors",
} as const;

const text = (max: number) =>
  z.string({ error: V.required }).trim().min(1, { error: V.required }).max(max, { error: V.tooLong });
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v), schema.nullable());
const int = (min: number, max: number) =>
  z.coerce.number({ error: V.invalid }).int({ error: V.invalid }).min(min, { error: VO.range }).max(max, {
    error: VO.range,
  });
const flag = z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean());
const expectedVersion = z.coerce.number().int().positive().optional();

/** Months of wage per year of service: up to two decimals, 0–12. */
const months = z.coerce
  .number({ error: V.invalid })
  .min(0, { error: VO.range })
  .max(12, { error: VO.range })
  .refine((n) => Math.round(n * 100) === n * 100, { error: V.invalid });

export type FactorStepInput = { minYears: number; factor: string };

const FACTOR = /^(\d+(?:\.\d{1,4})?)(?:\/(\d+(?:\.\d{1,4})?))?$/;

/**
 * Exit factor steps written as "years:factor" pairs, e.g. "0:0, 2:1/3, 5:2/3, 10:1". The first
 * step starts at 0 years and the years increase; a factor is a decimal or a fraction, 0 to 1.
 */
export function parseFactorSteps(text: string): FactorStepInput[] | null {
  const parts = text
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 10) return null;
  const steps: FactorStepInput[] = [];
  for (const part of parts) {
    const [y, f, extra] = part.split(":").map((s) => s.trim());
    if (extra !== undefined || y === undefined || f === undefined || !/^\d{1,2}(\.\d{1,2})?$/.test(y)) return null;
    const m = FACTOR.exec(f);
    if (!m) return null;
    const value = m[2] ? Number(m[1]) / Number(m[2]) : Number(m[1]);
    if (!Number.isFinite(value) || value < 0 || value > 1) return null;
    const minYears = Number(y);
    if (steps.length === 0 ? minYears !== 0 : minYears <= steps[steps.length - 1]!.minYears) return null;
    steps.push({ minYears, factor: f });
  }
  return steps;
}

export const formatFactorSteps = (steps: readonly FactorStepInput[]) =>
  steps.map((s) => `${s.minYears}:${s.factor}`).join(", ");

const factorSteps = z
  .string({ error: V.required })
  .trim()
  .min(1, { error: V.required })
  .max(200, { error: V.tooLong })
  .transform((s, ctx) => {
    const steps = parseFactorSteps(s);
    if (!steps) {
      ctx.addIssue({ code: "custom", message: VS.factors });
      return z.NEVER;
    }
    return steps;
  });

const factorFields = Object.fromEntries(EXIT_TYPES.map((t) => [`factor_${t}`, factorSteps])) as Record<
  `factor_${(typeof EXIT_TYPES)[number]}`,
  typeof factorSteps
>;

/** A new version of a rule set, from a date (two tiers, as in the Saudi preset). */
export const eosVersionInput = z.object({
  ruleSetId: uuid,
  effectiveFrom: isoDate,
  firstYears: int(1, 50),
  firstMonths: months,
  laterMonths: months,
  excludedUnpaidLeaveThresholdDays: int(0, 366),
  noticeDaysEmployee: int(0, 365),
  noticeDaysEmployer: int(0, 365),
  ...factorFields,
});
export type EosVersionInput = z.infer<typeof eosVersionInput>;

export const eosRuleSetCopyInput = z.object({ ruleSetId: uuid, nameAr, nameEn });
export const eosRuleSetIdInput = z.object({ ruleSetId: uuid, expectedVersion });

// --- Settlements -------------------------------------------------------------------------------

export const SETTLEMENT_STATUSES = ["calculated", "in_review", "approved", "locked", "paid", "reversed"] as const;
export const SETTLEMENT_LINE_KINDS = [
  "unpaid_salary",
  "eos",
  "leave_encashment",
  "notice_compensation",
  "loan_recovery",
  "manual_earning",
  "manual_deduction",
] as const;
export const MANUAL_LINE_KINDS = ["manual_earning", "manual_deduction"] as const;

const art87 = {
  art87: flag,
  art87Reason: optional(text(500)),
};
const art87Refine = <T extends { art87: boolean; art87Reason: string | null }>(v: T, ctx: z.RefinementCtx) => {
  if (v.art87 && !v.art87Reason) ctx.addIssue({ code: "custom", message: V.required, path: ["art87Reason"] });
};

export const settlementCreateInput = z.object({ employeeId: uuid, ...art87 }).superRefine(art87Refine);
export const settlementRecalcInput = z.object({ settlementId: uuid, ...art87 }).superRefine(art87Refine);
export const settlementIdInput = z.object({ settlementId: uuid });
/** The amount that counts for a line, with the reason (MODULES L). Signed: a deduction is negative. */
export const settlementOverrideInput = z.object({
  settlementId: uuid,
  lineId: uuid,
  amount: moneyAmount(-10_000_000, 10_000_000),
  reason: text(500),
});
export const settlementManualLineInput = z.object({
  settlementId: uuid,
  kind: z.enum(MANUAL_LINE_KINDS, { error: V.invalid }),
  description: text(200),
  amount: moneyAmount(0.01, 10_000_000),
});
export const settlementLineIdInput = z.object({ settlementId: uuid, lineId: uuid });
export const settlementPaidInput = z.object({
  settlementId: uuid,
  paidOn: isoDate,
  reference: optional(text(200)),
});
export const settlementReverseInput = z.object({ settlementId: uuid, reason: text(500) });
export const settlementListQuery = z.object({
  status: z.enum(SETTLEMENT_STATUSES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1).default(1),
});
