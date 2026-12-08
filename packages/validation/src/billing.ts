import { FEATURE_CODES } from "@dmhr/permissions";
import { z } from "zod";
import { checkbox, email, uuid, V } from "./common";
import { tenantName, tenantSlug } from "./tenant";

/** Phase 6 error keys (errors.validation.*). */
export const VB = {
  vatNumber: "errors.validation.vatNumber",
  crNumber: "errors.validation.crNumber",
  buildingNumber: "errors.validation.buildingNumber",
  postalCode: "errors.validation.postalCode",
  buyerId: "errors.validation.buyerId",
  money: "errors.validation.money",
  reason: "errors.validation.reason",
} as const;

const text = (max: number) =>
  z.string({ error: V.required }).trim().min(1, { error: V.required }).max(max, { error: V.tooLong });

/** A Saudi VAT number: 15 digits, starting and ending with 3 (ZATCA BR-KSA-39). */
export const vatNumber = z
  .string()
  .trim()
  .regex(/^3\d{13}3$/, { error: VB.vatNumber });
/** Commercial registration number: 10 digits. */
export const crNumber = z
  .string()
  .trim()
  .regex(/^\d{10}$/, { error: VB.crNumber });
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), schema.nullable());

/** National address parts ZATCA requires (BR-KSA-37, BR-KSA-66). */
export const nationalAddress = {
  street: text(200),
  building: z
    .string()
    .trim()
    .regex(/^\d{4}$/, { error: VB.buildingNumber }),
  district: text(100),
  city: text(100),
  postalCode: z
    .string()
    .trim()
    .regex(/^\d{5}$/, { error: VB.postalCode }),
};

/** The buyer on the tenant's invoices: a VAT number, or a CR number when not VAT-registered. */
export const billingProfileInput = z
  .object({
    legalName: text(200),
    vatNumber: optional(vatNumber),
    crNumber: optional(crNumber),
    ...nationalAddress,
    billingEmail: email,
  })
  .refine((v) => v.vatNumber !== null || v.crNumber !== null, { error: VB.buyerId, path: ["vatNumber"] });

export const BILLING_INTERVALS = ["monthly", "annual"] as const;
export const planChoiceInput = z.object({
  planVersionId: uuid,
  interval: z.enum(BILLING_INTERVALS, { error: V.invalid }),
});
export const cancelInput = z.object({ cancel: z.boolean() });
export const invoiceIdInput = z.object({ invoiceId: uuid });

export const supportDecisionInput = z.object({
  grantId: uuid,
  approve: z.boolean(),
  includeSensitive: checkbox,
});
export const supportGrantIdInput = z.object({ grantId: uuid });

// --- Platform console --------------------------------------------------------------------

export const reasonText = z
  .string({ error: VB.reason })
  .trim()
  .min(3, { error: VB.reason })
  .max(500, { error: V.tooLong });

export const tenantReasonInput = z.object({ tenantId: uuid, reason: reasonText });
export const extendTrialInput = z.object({
  tenantId: uuid,
  days: z.coerce
    .number({ error: V.invalid })
    .int({ error: V.invalid })
    .min(1, { error: V.invalid })
    .max(90, { error: V.invalid }),
  reason: reasonText,
});
export const featureOverrideInput = z.object({
  tenantId: uuid,
  featureCode: z.enum(FEATURE_CODES, { error: V.invalid }),
  state: z.enum(["on", "off", "plan"], { error: V.invalid }),
  reason: reasonText,
});
export const LIMIT_CODES = ["active_employees", "companies", "branches", "admin_users", "storage_gb"] as const;
export const limitOverrideInput = z
  .object({
    tenantId: uuid,
    limitCode: z.enum(LIMIT_CODES, { error: V.invalid }),
    mode: z.enum(["plan", "unlimited", "value"], { error: V.invalid }),
    value: z.preprocess(
      (v) => (v === "" || v === null || v === undefined ? undefined : v),
      z.coerce
        .number({ error: V.invalid })
        .int({ error: V.invalid })
        .min(0, { error: V.invalid })
        .max(1_000_000)
        .optional(),
    ),
    reason: reasonText,
  })
  .refine((v) => v.mode !== "value" || v.value !== undefined, { error: V.required, path: ["value"] });

export const createTenantInput = z.object({
  name: tenantName,
  slug: tenantSlug,
  ownerEmail: email,
  reason: reasonText,
});

export const SUPPORT_HOURS = [1, 4, 24, 72] as const;
export const supportRequestInput = z.object({
  tenantId: uuid,
  reason: reasonText,
  hours: z.coerce
    .number({ error: V.invalid })
    .refine((h) => (SUPPORT_HOURS as readonly number[]).includes(h), { error: V.invalid }),
});

/** Money as typed: up to 2 decimals, at most 1,000,000. */
export const moneyText = z
  .string({ error: V.required })
  .trim()
  .regex(/^\d{1,7}(\.\d{1,2})?$/, { error: VB.money });

export const newPlanInput = z.object({
  code: z
    .string({ error: V.required })
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,29}$/, { error: V.invalid }),
  nameAr: text(60),
  nameEn: text(60),
});
export const planIdInput = z.object({ planId: uuid });
export const planVersionIdInput = z.object({ planVersionId: uuid });

/** A limit as typed: empty means unlimited. */
const limitValue = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? null : v),
  z.coerce
    .number({ error: V.invalid })
    .int({ error: V.invalid })
    .min(0, { error: V.invalid })
    .max(1_000_000)
    .nullable(),
);

/** A draft version: prices, features, and limits (empty = unlimited). */
export const planVersionInput = z.object({
  planVersionId: uuid,
  monthlyPrice: moneyText,
  annualPrice: moneyText,
  features: z.array(z.enum(FEATURE_CODES, { error: V.invalid })).max(FEATURE_CODES.length),
  limits: z.object({
    active_employees: limitValue,
    companies: limitValue,
    branches: limitValue,
    admin_users: limitValue,
    storage_gb: limitValue,
  }),
});

export const sellerInput = z.object({
  nameAr: text(200),
  nameEn: text(200),
  vatNumber,
  crNumber,
  ...nationalAddress,
});

export const maintenanceInput = z.object({
  enabled: checkbox,
  messageAr: z.string().trim().max(300, { error: V.tooLong }),
  messageEn: z.string().trim().max(300, { error: V.tooLong }),
});

export const ZATCA_ENVIRONMENTS = ["developer_portal", "simulation", "core"] as const;
export const zatcaOnboardInput = z.object({
  environment: z.enum(ZATCA_ENVIRONMENTS, { error: V.invalid }),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, { error: V.code }),
});

export const PLATFORM_ROLE_CODES = ["super_admin", "support", "billing"] as const;
export const staffInput = z.object({ email, role: z.enum(PLATFORM_ROLE_CODES, { error: V.invalid }) });
export const staffUpdateInput = z.object({
  userId: uuid,
  role: z.enum(PLATFORM_ROLE_CODES, { error: V.invalid }),
  active: z.boolean(),
});
