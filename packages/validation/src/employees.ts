import {
  formatHijri,
  gregorianOfHijri,
  isValidSaudiIban,
  isValidSaudiIdNumber,
  normalizeIban,
  parseHijri,
  PROBATION_MAX_DAYS,
} from "@dmhr/business-logic";
import { z } from "zod";
import { checkbox, email, uuid, V } from "./common";
import { isoDate, orgAddress, VO } from "./organization";

/** Phase 8 error keys (errors.validation.*). */
export const VE = {
  nationalId: "errors.validation.nationalId",
  iqama: "errors.validation.iqama",
  identityNumber: "errors.validation.identityNumber",
  iban: "errors.validation.iban",
  phone: "errors.validation.phone",
  nationality: "errors.validation.nationality",
  hijriDate: "errors.validation.hijriDate",
  endDateRequired: "errors.validation.endDateRequired",
  categoryCode: "errors.validation.categoryCode",
  reminderOffsets: "errors.validation.reminderOffsets",
  documentType: "errors.validation.documentType",
  documentSize: "errors.validation.documentSize",
  importType: "errors.validation.importType",
  importSize: "errors.validation.importSize",
  birthDate: "errors.validation.birthDate",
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
const note = optional(text(1000));
/** A checkbox that may be absent from the form: absent is false. */
const flag = checkbox.optional().transform((v) => v === true);
const after = (from: string | null | undefined, to: string | null | undefined) => !from || !to || to > from;

// --- Value types ------------------------------------------------------------------------------

export const nationality = z
  .string({ error: V.required })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, { error: VE.nationality });

/** A phone number as typed: digits with an optional leading +, spaces and dashes ignored. */
export const phone = z
  .string({ error: V.required })
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ""))
  .pipe(z.string().regex(/^\+?\d{8,15}$/, { error: VE.phone }));

export const iban = z
  .string({ error: V.required })
  .transform(normalizeIban)
  .refine(isValidSaudiIban, { error: VE.iban });

/** "1447-09-12" in Umm al-Qura (D25): must be a real day. */
export const hijriDate = z
  .string()
  .trim()
  .refine(
    (v) => {
      const h = parseHijri(v);
      return h !== null && gregorianOfHijri(h) !== null;
    },
    { error: VE.hijriDate },
  );

/**
 * An expiry entered as either Gregorian or Hijri (D25). The output always carries the Gregorian
 * date; the Hijri text is kept for display when that's how it was entered.
 */
const expiryFields = {
  expiryDate: optional(isoDate),
  expiryHijri: optional(hijriDate),
};
function resolveExpiry<T extends { expiryDate: string | null; expiryHijri: string | null }>(v: T) {
  if (v.expiryHijri) {
    const h = parseHijri(v.expiryHijri)!;
    return { ...v, expiryDate: gregorianOfHijri(h), expiryHijri: formatHijri(h) };
  }
  return v;
}

export const EMPLOYEE_STATUSES = ["pre_boarding", "probation", "active", "on_notice", "exited"] as const;
export const GENDERS = ["male", "female"] as const;
export const MARITAL_STATUSES = ["single", "married", "divorced", "widowed"] as const;
export const IDENTITY_TYPES = ["national_id", "iqama", "passport", "border_number", "visa"] as const;
export const EMPLOYMENT_TYPES = ["full_time", "part_time", "temporary"] as const;
export const CONTRACT_TYPES = ["fixed_term", "open_ended"] as const;
export const EXIT_TYPES = [
  "resignation",
  "termination",
  "termination_art80",
  "contract_expiry",
  "mutual_agreement",
  "death",
  "disability",
  "other",
] as const;
/** Exit types a resignation can carry; the rest are terminations (D45). */
export const RESIGNATION_EXIT_TYPES = ["resignation"] as const;
export const TERMINATION_EXIT_TYPES = EXIT_TYPES.filter((t) => t !== "resignation");

// --- Profile (MODULES E) ----------------------------------------------------------------------

const profileFields = {
  firstNameAr: text(60),
  fatherNameAr: optional(text(60)),
  grandfatherNameAr: optional(text(60)),
  familyNameAr: text(60),
  firstNameEn: text(60),
  fatherNameEn: optional(text(60)),
  grandfatherNameEn: optional(text(60)),
  familyNameEn: text(60),
  gender: z.enum(GENDERS, { error: V.required }),
  birthDate: optional(isoDate),
  maritalStatus: optional(z.enum(MARITAL_STATUSES, { error: V.invalid })),
  nationality,
  workEmail: optional(email),
  personalEmail: optional(email),
  mobile: optional(phone),
  address: orgAddress,
  /** Social-insurance registration date (CALCULATIONS §8). */
  siRegisteredOn: optional(isoDate),
};

export const employeeProfileInput = z.object({ employeeId: uuid, expectedVersion, ...profileFields });
export type EmployeeProfileInput = z.infer<typeof employeeProfileInput>;

// --- Employment (effective-dated) -------------------------------------------------------------

/** Where the employee works. Every reference is checked to belong to the company. */
export const employmentFields = {
  companyId: uuid,
  branchId: uuid,
  departmentId: uuid,
  teamId: optional(uuid),
  positionId: optional(uuid),
  designationId: optional(uuid),
  gradeId: optional(uuid),
  employeeCategoryId: optional(uuid),
  managerEmployeeId: optional(uuid),
  employmentType: z.enum(EMPLOYMENT_TYPES, { error: V.invalid }).default("full_time"),
  /** Null: the branch's calendar, else the company's default. */
  workCalendarId: optional(uuid),
};
export const employmentInput = z.object(employmentFields);
export type EmploymentInput = z.infer<typeof employmentInput>;

const contractFields = {
  contractType: z.enum(CONTRACT_TYPES, { error: V.invalid }).default("open_ended"),
  contractEndDate: optional(isoDate),
  /** CALCULATIONS §10 row 9: up to 90 days, at most 180 with extensions. */
  probationDays: int(0, PROBATION_MAX_DAYS).default(90),
  /** CALCULATIONS §10 row 10. */
  noticeDaysEmployee: int(0, 365).default(30),
  noticeDaysEmployer: int(0, 365).default(60),
};
type ContractShape = { contractType: string; contractEndDate: string | null };
const fixedTermHasEnd = (v: ContractShape) => v.contractType !== "fixed_term" || v.contractEndDate !== null;

/** Hire (D45): the person, the first employment record and the contract, in one step. */
export const hireInput = z
  .object({
    ...profileFields,
    ...employmentFields,
    hireDate: isoDate,
    ...contractFields,
    /** The main identity document, optional at hire (national ID for Saudis, Iqama otherwise). */
    identityType: optional(z.enum(["national_id", "iqama", "passport", "border_number"], { error: V.invalid })),
    identityNumber: optional(text(20)),
    ...expiryFields,
  })
  .refine(fixedTermHasEnd, { error: VE.endDateRequired, path: ["contractEndDate"] })
  .refine((v) => after(v.hireDate, v.contractEndDate) || v.contractEndDate === v.hireDate, {
    error: VO.dateOrder,
    path: ["contractEndDate"],
  })
  .refine((v) => !v.birthDate || v.birthDate < v.hireDate, { error: VE.birthDate, path: ["birthDate"] })
  .superRefine((v, ctx) => identityIssues(v.identityType, v.identityNumber, ctx))
  .transform(resolveExpiry);
export type HireInput = z.infer<typeof hireInput>;

// --- Identity documents -----------------------------------------------------------------------

function identityIssues(type: string | null | undefined, number: string | null | undefined, ctx: z.RefinementCtx) {
  if (!type && !number) return;
  if (!type) return ctx.addIssue({ code: "custom", message: V.required, path: ["identityType"] });
  if (!number) return ctx.addIssue({ code: "custom", message: V.required, path: ["identityNumber"] });
  const path = ["identityNumber"];
  if (type === "national_id" && !isValidSaudiIdNumber(number, "national_id"))
    ctx.addIssue({ code: "custom", message: VE.nationalId, path });
  else if (type === "iqama" && !isValidSaudiIdNumber(number, "iqama"))
    ctx.addIssue({ code: "custom", message: VE.iqama, path });
  else if (!/^[A-Z0-9]{4,20}$/i.test(number)) ctx.addIssue({ code: "custom", message: VE.identityNumber, path });
}

export const identityInput = z
  .object({
    employeeId: uuid,
    identityType: z.enum(IDENTITY_TYPES, { error: V.required }),
    identityNumber: z.string({ error: V.required }).trim().toUpperCase(),
    issueDate: optional(isoDate),
    ...expiryFields,
  })
  .superRefine((v, ctx) => identityIssues(v.identityType, v.identityNumber, ctx))
  .transform(resolveExpiry)
  .refine((v) => after(v.issueDate, v.expiryDate), { error: VO.dateOrder, path: ["expiryDate"] });
export type IdentityInput = z.infer<typeof identityInput>;

// --- Bank account (sensitive) -----------------------------------------------------------------

export const bankAccountInput = z.object({
  employeeId: uuid,
  bankName: text(100),
  iban,
  accountHolder: text(140),
  /** From this date the new account is used; the previous one ends the day before. */
  effectiveFrom: isoDate,
});
export type BankAccountInput = z.infer<typeof bankAccountInput>;

// --- Contacts and dependants ------------------------------------------------------------------

export const emergencyContactInput = z.object({
  id: uuid.optional(),
  employeeId: uuid,
  name: text(120),
  relationship: text(60),
  phone,
  isPrimary: flag,
});
export type EmergencyContactInput = z.infer<typeof emergencyContactInput>;

export const dependantInput = z.object({
  id: uuid.optional(),
  employeeId: uuid,
  nameAr: text(120),
  nameEn: text(120),
  relationship: text(60),
  birthDate: optional(isoDate),
  identityNumber: optional(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{4,20}$/, { error: VE.identityNumber }),
  ),
});
export type DependantInput = z.infer<typeof dependantInput>;

export const removeChildInput = z.object({ id: uuid, employeeId: uuid });

// --- Contracts --------------------------------------------------------------------------------

/** A renewal replaces the active contract from its start date (history kept). */
export const contractInput = z
  .object({ employeeId: uuid, startDate: isoDate, ...contractFields })
  .refine(fixedTermHasEnd, { error: VE.endDateRequired, path: ["contractEndDate"] })
  .refine((v) => !v.contractEndDate || v.contractEndDate >= v.startDate, {
    error: VO.dateOrder,
    path: ["contractEndDate"],
  });
export type ContractInput = z.infer<typeof contractInput>;

// --- Lifecycle events (D45) -------------------------------------------------------------------

/** Idempotency key for submissions that start a workflow (API_AND_SERVER_ACTIONS §2.5). */
const idempotencyKey = uuid;

/** Confirmation ends probation on the given date (through the workflow). */
export const confirmationInput = z.object({ employeeId: uuid, effectiveDate: isoDate, note, idempotencyKey });

/** Extends probation to a new end date (CALCULATIONS §10 row 9: at most 180 days in total). */
export const probationExtensionInput = z.object({
  employeeId: uuid,
  newEndDate: isoDate,
  note: text(1000),
  idempotencyKey,
});

/** Promotion or transfer: a new employment record from the effective date (MODULES E AC2). */
export const EMPLOYMENT_CHANGE_TYPES = ["promotion", "transfer"] as const;
export const employmentChangeInput = z.object({
  employeeId: uuid,
  type: z.enum(EMPLOYMENT_CHANGE_TYPES, { error: V.invalid }),
  effectiveDate: isoDate,
  ...employmentFields,
  note,
});
export type EmploymentChangeInput = z.infer<typeof employmentChangeInput>;

/** Resignation or termination (D45): exit date, last working day, type and reason. */
export const exitInput = z
  .object({
    employeeId: uuid,
    kind: z.enum(["resignation", "termination"], { error: V.invalid }),
    noticeGivenOn: isoDate,
    lastWorkingDay: isoDate,
    exitDate: isoDate,
    exitType: z.enum(EXIT_TYPES, { error: V.required }),
    reason: text(1000),
    idempotencyKey,
  })
  .refine((v) => v.lastWorkingDay <= v.exitDate, { error: VO.dateOrder, path: ["lastWorkingDay"] })
  .refine((v) => v.noticeGivenOn <= v.exitDate, { error: VO.dateOrder, path: ["exitDate"] })
  .refine(
    (v) =>
      v.kind === "resignation"
        ? (RESIGNATION_EXIT_TYPES as readonly string[]).includes(v.exitType)
        : v.exitType !== "resignation",
    { error: V.invalid, path: ["exitType"] },
  );
export type ExitInput = z.infer<typeof exitInput>;

/** Rehire (MODULES E): a new period on the same person; earlier periods stay unchanged. */
export const rehireInput = z
  .object({ employeeId: uuid, hireDate: isoDate, ...employmentFields, ...contractFields, note })
  .refine(fixedTermHasEnd, { error: VE.endDateRequired, path: ["contractEndDate"] })
  .refine((v) => !v.contractEndDate || v.contractEndDate >= v.hireDate, {
    error: VO.dateOrder,
    path: ["contractEndDate"],
  });
export type RehireInput = z.infer<typeof rehireInput>;

export const cancelEventInput = z.object({ eventId: uuid });

/** Self-service invitation (D46): the account is linked to the employee. */
export const inviteEmployeeInput = z.object({ employeeId: uuid, email });

// --- Organization heads (D41, deferred to Phase 8) --------------------------------------------

export const ORG_HEAD_KINDS = ["branch", "department", "team"] as const;
export const orgHeadInput = z.object({
  kind: z.enum(ORG_HEAD_KINDS),
  id: uuid,
  /** Null removes the manager, head or lead. */
  employeeId: optional(uuid),
});
export type OrgHeadInput = z.infer<typeof orgHeadInput>;

// --- Employee list ----------------------------------------------------------------------------

export const employeeListQuery = z.object({
  q: optional(z.string().trim().max(100)),
  companyId: optional(uuid),
  branchId: optional(uuid),
  departmentId: optional(uuid),
  status: optional(z.enum([...EMPLOYEE_STATUSES, "current"] as const)),
  page: int(1, 10_000).default(1),
});
export type EmployeeListQuery = z.infer<typeof employeeListQuery>;

// --- Documents (MODULES F) --------------------------------------------------------------------

/** D47: PDF, JPG and PNG, up to 20 MB, checked by magic bytes. */
export const DOCUMENT_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export const DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
export const DOCUMENT_SENSITIVITIES = ["normal", "identity", "confidential"] as const;
export const DOCUMENT_OWNER_TYPES = ["employee", "company"] as const;

const reminderOffsets = z.preprocess(
  (v) =>
    typeof v === "string"
      ? v
          .split(/[,\s،]+/)
          .filter(Boolean)
          .map(Number)
      : v,
  z
    .array(
      z
        .number({ error: VE.reminderOffsets })
        .int({ error: VE.reminderOffsets })
        .min(1, { error: VE.reminderOffsets })
        .max(365, { error: VE.reminderOffsets }),
    )
    .max(6, { error: VE.reminderOffsets })
    .transform((a) => [...new Set(a)].sort((x, y) => y - x)),
);

export const documentCategoryInput = z.object({
  id: uuid.optional(),
  code: z
    .string({ error: V.required })
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9_]{1,39}$/, { error: VE.categoryCode }),
  nameAr: text(120),
  nameEn: text(120),
  tracksExpiry: flag,
  reminderOffsets: reminderOffsets.default([60, 30, 7]),
  sensitivity: z.enum(DOCUMENT_SENSITIVITIES, { error: V.invalid }).default("normal"),
  appliesTo: z.enum(DOCUMENT_OWNER_TYPES, { error: V.invalid }).default("employee"),
});
export type DocumentCategoryInput = z.infer<typeof documentCategoryInput>;

const documentFileFields = {
  fileName: text(200),
  contentType: z.enum(DOCUMENT_TYPES, { error: VE.documentType }),
  size: z.coerce.number().int().min(1, { error: V.invalid }).max(DOCUMENT_MAX_BYTES, { error: VE.documentSize }),
};

/** Details of a document: shared by new uploads and edits. */
const documentDetailFields = {
  categoryId: uuid,
  title: text(200),
  number: optional(text(60)),
  issueDate: optional(isoDate),
  ...expiryFields,
};

/** Step 1 of an upload: a new document, a new version of one, or the file HR requested. */
export const documentUploadInput = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("new"),
      ownerType: z.enum(DOCUMENT_OWNER_TYPES),
      employeeId: optional(uuid),
      companyId: optional(uuid),
      ...documentDetailFields,
      ...documentFileFields,
    })
    .refine((v) => (v.ownerType === "employee" ? v.employeeId !== null : v.companyId !== null), {
      error: V.required,
      path: ["employeeId"],
    })
    .transform(resolveExpiry)
    .refine((v) => after(v.issueDate, v.expiryDate), { error: VO.dateOrder, path: ["expiryDate"] }),
  z.object({ mode: z.literal("version"), documentId: uuid, note, ...documentFileFields }),
]);
export type DocumentUploadInput = z.infer<typeof documentUploadInput>;

export const documentConfirmInput = z.object({ fileId: uuid });

export const documentUpdateInput = z
  .object({ documentId: uuid, expectedVersion, ...documentDetailFields })
  .transform(resolveExpiry)
  .refine((v) => after(v.issueDate, v.expiryDate), { error: VO.dateOrder, path: ["expiryDate"] });
export type DocumentUpdateInput = z.infer<typeof documentUpdateInput>;

/** HR asks the employee to upload a document (D46). */
export const documentRequestInput = z.object({
  employeeId: uuid,
  categoryId: uuid,
  title: text(200),
  requestNote: optional(text(1000)),
});

/** Soft delete needs a reason (MODULES F). */
export const documentDeleteInput = z.object({ documentId: uuid, reason: text(500) });

// --- Excel import (MODULES E) -----------------------------------------------------------------

export const IMPORT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
/** Rows per import: enough for an initial load, small enough for one transaction. */
export const IMPORT_MAX_ROWS = 2000;
export const importUploadInput = z.object({
  fileName: text(200),
  contentType: z.literal(IMPORT_TYPE, { error: VE.importType }),
  size: z.coerce.number().int().min(1, { error: V.invalid }).max(IMPORT_MAX_BYTES, { error: VE.importSize }),
});
export const importBatchInput = z.object({ batchId: uuid });

/** As-of date for the people org chart. */
export const asOfQuery = z.object({ asOf: optional(isoDate), companyId: optional(uuid) });

// --- Small inputs -----------------------------------------------------------------------------

/** The employee photo: PNG or JPG up to 2 MB, like company logos (D44). */
export const photoUploadInput = z.object({
  employeeId: uuid,
  fileName: text(200),
  contentType: z.enum(["image/png", "image/jpeg"], { error: "errors.validation.logoType" }),
  size: z.coerce
    .number()
    .int()
    .min(1, { error: V.invalid })
    .max(2 * 1024 * 1024, { error: "errors.validation.logoSize" }),
});
export const photoConfirmInput = z.object({ employeeId: uuid, fileId: uuid });
export const importValidateInput = z.object({ fileId: uuid, companyId: uuid });
export const documentLinkInput = z.object({ versionId: uuid, disposition: z.enum(["inline", "attachment"]) });
export const expiryQuery = z.object({
  status: z.enum(["attention", "expired", "expiring", "requested", "all"]).catch("attention").default("attention"),
  categoryId: optional(uuid).catch(null),
  page: int(1, 10_000).catch(1).default(1),
});
