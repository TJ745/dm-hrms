import { z } from "zod";
import { uuid, V } from "./common";
import { DOCUMENT_MAX_BYTES, DOCUMENT_TYPES, IMPORT_MAX_BYTES, IMPORT_TYPE, VE } from "./employees";
import { isoDate, nameAr, nameEn, orgCode, VO } from "./organization";

/** Phase 11 error keys (errors.validation.*). */
export const VP = {
  money: "errors.validation.money",
  period: "errors.validation.period",
  lines: "errors.validation.payLines",
  percentOf: "errors.validation.percentOf",
} as const;

const text = (max: number) =>
  z.string({ error: V.required }).trim().min(1, { error: V.required }).max(max, { error: V.tooLong });
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v), schema.nullable());
const int = (min: number, max: number) =>
  z.coerce.number({ error: V.invalid }).int({ error: V.invalid }).min(min, { error: VO.range }).max(max, {
    error: VO.range,
  });
/** Money in SAR with at most two decimals. */
export const moneyAmount = (min: number, max: number) =>
  z.coerce
    .number({ error: VP.money })
    .min(min, { error: VO.range })
    .max(max, { error: VO.range })
    .refine((n) => Math.round(n * 100) === Math.round(n * 1e6) / 1e4, { error: VP.money });
/** A percentage with up to four decimals (9.75 means 9.75%). */
const percent = (max: number) =>
  z.coerce
    .number({ error: V.invalid })
    .min(0, { error: VO.range })
    .max(max, { error: VO.range })
    .refine((n) => Math.round(n * 1e4) === Math.round(n * 1e8) / 1e4, { error: V.invalid });
const expectedVersion = z.coerce.number().int().positive().optional();
const flag = z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean());
/** A payroll month, YYYY-MM. */
export const payrollPeriod = z.string({ error: VP.period }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: VP.period });

/** Repeating form rows (`lines.0.amount` …) arrive keyed by index; blank rows are dropped. */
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

// --- Components and structures (MODULES J) ---------------------------------------------------

export const PAY_COMPONENT_KINDS = ["earning", "deduction"] as const;
export const PAY_COMPONENT_NATURES = ["fixed", "variable"] as const;
export const WAGE_BASE_FLAGS = [
  "inBasic",
  "inFixedGross",
  "inContributory",
  "inEos",
  "inEncashment",
  "inLoanCap",
] as const;

const componentFields = z.object({
  nameAr,
  nameEn,
  inBasic: flag,
  inFixedGross: flag,
  inContributory: flag,
  inEos: flag,
  inEncashment: flag,
  inLoanCap: flag,
  prorate: flag,
  payslipOrder: int(0, 999),
});

export const componentCreateInput = componentFields.extend({
  companyId: uuid,
  code: orgCode,
  kind: z.enum(PAY_COMPONENT_KINDS, { error: V.invalid }),
  nature: z.enum(PAY_COMPONENT_NATURES, { error: V.invalid }),
});
export type ComponentCreateInput = z.infer<typeof componentCreateInput>;

export const componentUpdateInput = componentFields.extend({
  componentId: uuid,
  expectedVersion,
  active: flag,
});
export type ComponentUpdateInput = z.infer<typeof componentUpdateInput>;

export const STRUCTURE_LINE_CALCS = ["amount", "percent"] as const;

const structureLine = z
  .object({
    componentId: uuid,
    calc: z.enum(STRUCTURE_LINE_CALCS, { error: V.invalid }),
    percent: optional(percent(1000)),
    ofComponentId: optional(uuid),
  })
  .superRefine((l, c) => {
    if (l.calc === "percent" && (!l.percent || !l.ofComponentId || l.ofComponentId === l.componentId))
      c.addIssue({ code: "custom", message: VP.percentOf, path: ["percent"] });
  })
  .transform((l) => (l.calc === "amount" ? { ...l, percent: null, ofComponentId: null } : l));

const structureLines = z.preprocess(
  toRows,
  z
    .array(structureLine)
    .min(1, { error: VP.lines })
    .max(20, { error: VP.lines })
    .refine((rows) => new Set(rows.map((r) => r.componentId)).size === rows.length, { error: VP.lines }),
);

export const structureCreateInput = z.object({ companyId: uuid, code: orgCode, nameAr, nameEn, lines: structureLines });
export type StructureCreateInput = z.infer<typeof structureCreateInput>;
export const structureUpdateInput = z.object({
  structureId: uuid,
  expectedVersion,
  nameAr,
  nameEn,
  active: flag,
  lines: structureLines,
});
export type StructureUpdateInput = z.infer<typeof structureUpdateInput>;

// --- Salaries (D58) ------------------------------------------------------------------------

export const salaryInput = z.object({
  employeeId: uuid,
  effectiveFrom: isoDate,
  structureId: optional(uuid),
  reason: text(500),
  lines: z.preprocess(
    toRows,
    z
      .array(z.object({ componentId: uuid, amount: moneyAmount(0, 10_000_000) }))
      .min(1, { error: VP.lines })
      .max(20, { error: VP.lines })
      .refine((rows) => new Set(rows.map((r) => r.componentId)).size === rows.length, { error: VP.lines }),
  ),
});
export type SalaryInput = z.infer<typeof salaryInput>;

/** Social-insurance membership (CALCULATIONS §8 eligibility). */
export const siMemberInput = z.object({
  employeeId: uuid,
  siRegisteredOn: optional(isoDate),
  siExempt: flag,
});
export type SiMemberInput = z.infer<typeof siMemberInput>;

// --- Social insurance (D17) ----------------------------------------------------------------

export const SI_NATIONALITY_GROUPS = ["saudi", "non_saudi", "any"] as const;

export const siVersionInput = z
  .object({
    schemeId: uuid,
    effectiveFrom: isoDate,
    ceiling: moneyAmount(1, 10_000_000),
    floor: moneyAmount(0, 10_000_000),
    prorate: flag,
  })
  .refine((v) => v.ceiling > v.floor, { error: VO.range, path: ["ceiling"] });
export type SiVersionInput = z.infer<typeof siVersionInput>;

export const siRateInput = z
  .object({
    schemeId: uuid,
    branchCode: z
      .string({ error: V.required })
      .trim()
      .regex(/^[a-z][a-z0-9_]{0,39}$/, { error: V.invalid }),
    nationalityGroup: z.enum(SI_NATIONALITY_GROUPS, { error: V.invalid }),
    cohortFrom: optional(isoDate),
    cohortTo: optional(isoDate),
    employeeRate: percent(100),
    employerRate: percent(100),
    effectiveFrom: isoDate,
  })
  .refine((r) => !r.cohortFrom || !r.cohortTo || r.cohortTo > r.cohortFrom, {
    error: "errors.validation.dateOrder",
    path: ["cohortTo"],
  });
export type SiRateInput = z.infer<typeof siRateInput>;
export const siRateEndInput = z.object({ rateId: uuid, effectiveTo: isoDate });

// --- Variable inputs -------------------------------------------------------------------------

export const payrollInputCreate = z.object({
  companyId: uuid,
  period: payrollPeriod,
  employeeId: uuid,
  componentId: uuid,
  amount: moneyAmount(0.01, 10_000_000),
  note: optional(text(500)),
  runId: optional(uuid),
});
export type PayrollInputCreate = z.infer<typeof payrollInputCreate>;
export const payrollInputIdInput = z.object({ inputId: uuid });

export const payrollImportUploadInput = z.object({
  fileName: text(200),
  contentType: z.literal(IMPORT_TYPE, { error: VE.importType }),
  size: z.coerce.number().int().min(1, { error: V.invalid }).max(IMPORT_MAX_BYTES, { error: VE.importSize }),
});
export const payrollImportInput = z.object({ companyId: uuid, period: payrollPeriod, fileId: uuid });
export type PayrollImportInput = z.infer<typeof payrollImportInput>;

// --- Runs (CALCULATIONS §7.2) -----------------------------------------------------------------

export const PAYROLL_RUN_TYPES = ["regular", "off_cycle", "reversal"] as const;
export const PAYROLL_RUN_STATUSES = [
  "draft",
  "calculating",
  "calculated",
  "in_review",
  "approved",
  "locked",
  "paid",
  "stale",
  "reversed",
] as const;

export const runCreateInput = z.object({
  companyId: uuid,
  period: payrollPeriod,
  type: z.enum(["regular", "off_cycle"], { error: V.invalid }),
  note: optional(text(500)),
});
export type RunCreateInput = z.infer<typeof runCreateInput>;
export const runIdInput = z.object({ runId: uuid });
export const runOverrideInput = z.object({ runId: uuid, employeeId: uuid, reason: text(500) });
export const runReverseInput = z.object({ runId: uuid, reason: text(500) });

export const adjustmentInput = z.object({
  employeeId: uuid,
  componentId: uuid,
  period: payrollPeriod,
  amount: moneyAmount(0.01, 10_000_000),
  reason: text(500),
  originRunId: optional(uuid),
});
export type AdjustmentInput = z.infer<typeof adjustmentInput>;

// --- Loans and advances (MODULES K) ---------------------------------------------------------

export const LOAN_KINDS = ["loan", "advance"] as const;
export const LOAN_CAP_POLICIES = ["block", "allow_with_consent"] as const;
export const LOAN_STATUSES = ["requested", "approved", "rejected", "cancelled", "active", "settled"] as const;

const loanTypeFields = z.object({
  nameAr,
  nameEn,
  maxAmount: optional(moneyAmount(1, 10_000_000)),
  maxSalaryMultiple: optional(
    z.coerce.number({ error: V.invalid }).min(0.01, { error: VO.range }).max(100, { error: VO.range }),
  ),
  maxInstallments: int(1, 120),
  minServiceMonths: int(0, 600),
  maxConcurrent: int(1, 10),
  capPolicy: z.enum(LOAN_CAP_POLICIES, { error: V.invalid }),
});
export const loanTypeCreateInput = loanTypeFields.extend({
  companyId: uuid,
  code: orgCode,
  kind: z.enum(LOAN_KINDS, { error: V.invalid }),
});
export type LoanTypeCreateInput = z.infer<typeof loanTypeCreateInput>;
export const loanTypeUpdateInput = loanTypeFields.extend({ loanTypeId: uuid, expectedVersion, active: flag });
export type LoanTypeUpdateInput = z.infer<typeof loanTypeUpdateInput>;

export const loanRequestInput = z.object({
  /** Absent: the member's own employee record (self-service). */
  employeeId: optional(uuid),
  loanTypeId: uuid,
  principal: moneyAmount(1, 10_000_000),
  installmentCount: int(1, 120),
  firstPeriod: payrollPeriod,
  reason: optional(text(500)),
  consentFileId: optional(uuid),
});
export type LoanRequestInput = z.infer<typeof loanRequestInput>;
export const loanUploadInput = z.object({
  fileName: text(200),
  contentType: z.enum(DOCUMENT_TYPES, { error: VE.documentType }),
  size: z.coerce.number().int().min(1, { error: V.invalid }).max(DOCUMENT_MAX_BYTES, { error: VE.documentSize }),
});
export const loanIdInput = z.object({ loanId: uuid });
export const loanDisburseInput = z.object({ loanId: uuid, reference: optional(text(200)) });
export const loanChangeInput = z.object({
  loanId: uuid,
  kind: z.enum(["defer", "settle"], { error: V.invalid }),
  reason: text(500),
  reference: optional(text(200)),
});
export type LoanChangeInput = z.infer<typeof loanChangeInput>;

// --- Page queries ------------------------------------------------------------------------------

const queryId = optional(uuid).catch(null);
export const payrollPageQuery = z.object({
  companyId: queryId,
  period: optional(payrollPeriod).catch(null),
  page: z.coerce.number().int().min(1).max(10_000).catch(1).default(1),
});
export const loanListQuery = z.object({
  companyId: queryId,
  status: optional(z.enum(LOAN_STATUSES)).catch(null),
  page: z.coerce.number().int().min(1).max(10_000).catch(1).default(1),
});
