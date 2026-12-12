import { z } from "zod";
import { checkbox, email, uuid, V } from "./common";
import { DOCUMENT_MAX_BYTES, DOCUMENT_TYPES, MARITAL_STATUSES, phone, VE } from "./employees";
import { isoDate, nameAr, nameEn, orgAddress, VO } from "./organization";

// Phase 13: employee and manager portals (MODULES M, N; D65–D68).

export const VG = {
  formSchema: "errors.validation.hrRequestForm",
  dateTime: "errors.validation.dateTime",
  audience: "errors.validation.audience",
  range: "errors.validation.reportRange",
} as const;

const text = (max: number) =>
  z.string({ error: V.required }).trim().min(1, { error: V.required }).max(max, { error: V.tooLong });
/** Empty form fields become null. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v), schema.nullable());
const flag = checkbox.optional().transform((v) => v === true);
const expectedVersion = z.coerce.number().int().positive().optional();
const note = optional(text(1000));

// --- HR requests (MODULES M, D66) -------------------------------------------------------------

export const HR_REQUEST_STATUSES = ["pending", "approved", "fulfilled", "rejected", "cancelled"] as const;
export const HR_REQUEST_FIELD_KINDS = ["text", "textarea", "date", "number", "select"] as const;
export type HrRequestFieldKind = (typeof HR_REQUEST_FIELD_KINDS)[number];

const fieldKey = z
  .string({ error: V.required })
  .trim()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/, { error: VG.formSchema });
const option = z.object({
  value: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{1,40}$/, { error: VG.formSchema }),
  labelAr: text(80),
  labelEn: text(80),
});
const formField = z
  .object({
    key: fieldKey,
    kind: z.enum(HR_REQUEST_FIELD_KINDS, { error: V.invalid }),
    labelAr: text(80),
    labelEn: text(80),
    required: z.boolean().default(false),
    options: z.array(option).max(20).optional(),
  })
  .refine((f) => f.kind !== "select" || (f.options?.length ?? 0) >= 1, { error: VG.formSchema });
export type HrRequestField = z.infer<typeof formField>;

/** What `hr_request_type.form_schema` holds: up to 10 fields with distinct keys. */
export const hrRequestFormSchema = z
  .object({ fields: z.array(formField).max(10, { error: VG.formSchema }) })
  .refine((s) => new Set(s.fields.map((f) => f.key)).size === s.fields.length, { error: VG.formSchema });
export type HrRequestFormSchema = z.infer<typeof hrRequestFormSchema>;

/** The preset types (D66), created for every company; the migration inserts the same rows. */
export const HR_REQUEST_PRESETS: {
  code: string;
  nameAr: string;
  nameEn: string;
  formSchema: HrRequestFormSchema;
  requiresResponseFile: boolean;
}[] = [
  {
    code: "salary_certificate",
    nameAr: "شهادة راتب",
    nameEn: "Salary certificate",
    formSchema: {
      fields: [
        { key: "addressedTo", kind: "text", labelAr: "الجهة الموجّه إليها", labelEn: "Addressed to", required: true },
        { key: "purpose", kind: "text", labelAr: "الغرض", labelEn: "Purpose", required: false },
      ],
    },
    requiresResponseFile: true,
  },
  {
    code: "experience_letter",
    nameAr: "شهادة خبرة",
    nameEn: "Experience letter",
    formSchema: {
      fields: [
        { key: "addressedTo", kind: "text", labelAr: "الجهة الموجّه إليها", labelEn: "Addressed to", required: false },
        {
          key: "language",
          kind: "select",
          labelAr: "اللغة",
          labelEn: "Language",
          required: true,
          options: [
            { value: "ar", labelAr: "العربية", labelEn: "Arabic" },
            { value: "en", labelAr: "الإنجليزية", labelEn: "English" },
          ],
        },
      ],
    },
    requiresResponseFile: true,
  },
  {
    code: "general_request",
    nameAr: "طلب عام",
    nameEn: "General request",
    formSchema: {
      fields: [{ key: "details", kind: "textarea", labelAr: "التفاصيل", labelEn: "Details", required: true }],
    },
    requiresResponseFile: false,
  },
];

/** The answers to a type's form: every field checked by its kind; absent optional ones are null. */
export function hrRequestAnswers(schema: HrRequestFormSchema) {
  const shape: Record<string, z.ZodType> = {};
  for (const f of schema.fields) {
    let field: z.ZodType;
    switch (f.kind) {
      case "text":
        field = text(300);
        break;
      case "textarea":
        field = text(2000);
        break;
      case "date":
        field = isoDate;
        break;
      case "number":
        field = z
          .string({ error: V.required })
          .trim()
          .regex(/^-?\d{1,12}(\.\d{1,4})?$/, { error: V.invalid });
        break;
      case "select": {
        const values = (f.options ?? []).map((o) => o.value);
        field = z.string({ error: V.required }).refine((v) => values.includes(v), { error: V.invalid });
        break;
      }
    }
    shape[f.key] = f.required ? field : optional(field);
  }
  return z.object(shape);
}

const typeFields = {
  nameAr,
  nameEn,
  descriptionAr: optional(text(500)),
  descriptionEn: optional(text(500)),
  requiresResponseFile: flag,
  /** The form's fields as JSON (the type editor posts them as one value); one error for the whole form. */
  formSchema: z.unknown().transform((v, ctx): HrRequestFormSchema => {
    let value = v;
    if (typeof v === "string") {
      try {
        value = JSON.parse(v);
      } catch {
        value = null;
      }
    }
    const parsed = hrRequestFormSchema.safeParse(value);
    if (!parsed.success) {
      ctx.addIssue({ code: "custom", message: VG.formSchema });
      return z.NEVER;
    }
    return parsed.data;
  }),
};

export const hrRequestTypeCreateInput = z.object({
  companyId: uuid,
  code: z
    .string({ error: V.required })
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{2,40}$/, { error: VO.orgCode }),
  ...typeFields,
});
export type HrRequestTypeCreateInput = z.infer<typeof hrRequestTypeCreateInput>;

export const hrRequestTypeUpdateInput = z.object({
  typeId: uuid,
  expectedVersion,
  ...typeFields,
  active: flag,
});
export type HrRequestTypeUpdateInput = z.infer<typeof hrRequestTypeUpdateInput>;

/** The employee's request: the answers are checked against the type's form on the server. */
export const hrRequestSubmitInput = z.object({
  typeId: uuid,
  answers: z.record(z.string(), z.unknown()).default({}),
});
export type HrRequestSubmitInput = z.infer<typeof hrRequestSubmitInput>;

export const hrRequestIdInput = z.object({ requestId: uuid });

export const hrRequestUploadInput = z.object({
  requestId: uuid,
  fileName: text(200),
  contentType: z.enum(DOCUMENT_TYPES, { error: VE.documentType }),
  size: z.coerce.number().int().min(1, { error: V.invalid }).max(DOCUMENT_MAX_BYTES, { error: VE.documentSize }),
});

export const hrRequestFulfilInput = z.object({
  requestId: uuid,
  fileId: optional(uuid),
  note,
});
export type HrRequestFulfilInput = z.infer<typeof hrRequestFulfilInput>;

export const hrRequestListQuery = z.object({
  status: z.enum(HR_REQUEST_STATUSES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1).default(1),
});

// --- Announcements (MODULES M) ----------------------------------------------------------------

export const AUDIENCE_KINDS = ["tenant", "company", "branch", "department", "role"] as const;
export type AudienceKind = (typeof AUDIENCE_KINDS)[number];
export const announcementAudience = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tenant") }),
  z.object({
    kind: z.enum(["company", "branch", "department", "role"]),
    ids: z.array(uuid).min(1, { error: VG.audience }).max(50),
  }),
]);
export type AnnouncementAudience = z.infer<typeof announcementAudience>;

/** Who an announcement reaches: the member's roles and the position of their employee record. */
export type AudienceMember = {
  roleIds: readonly string[];
  /** Null: the member isn't linked to an employee who is employed. */
  position: { companyId: string; branchId: string; departmentPath: readonly string[] } | null;
};

/**
 * The one rule for an announcement's audience, used by the app (who sees it) and the worker
 * (who is notified): everyone; members holding one of the roles; or employees whose current
 * position is in one of the companies, branches or departments (with their sub-departments).
 */
export function matchesAudience(audience: AnnouncementAudience, member: AudienceMember): boolean {
  switch (audience.kind) {
    case "tenant":
      return true;
    case "role":
      return member.roleIds.some((r) => audience.ids.includes(r));
    case "company":
      return member.position !== null && audience.ids.includes(member.position.companyId);
    case "branch":
      return member.position !== null && audience.ids.includes(member.position.branchId);
    case "department":
      return member.position !== null && member.position.departmentPath.some((d) => audience.ids.includes(d));
  }
}

/** A local time in Riyadh from a datetime-local field (YYYY-MM-DDTHH:mm). Riyadh has no DST. */
export const riyadhDateTime = z
  .string({ error: V.required })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, { error: VG.dateTime })
  .transform((v, ctx) => {
    const at = new Date(`${v}:00+03:00`);
    if (Number.isNaN(at.getTime())) {
      ctx.addIssue({ code: "custom", message: VG.dateTime });
      return z.NEVER;
    }
    return at;
  });

const announcementFields = {
  titleAr: text(200),
  titleEn: text(200),
  bodyAr: text(5000),
  bodyEn: text(5000),
  audienceKind: z.enum(AUDIENCE_KINDS, { error: V.invalid }),
  /** Company, branch, department or role IDs (one per form value). */
  audienceIds: z.preprocess(
    (v) => (v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : [v]),
    z.array(uuid).max(50),
  ),
  publishAt: riyadhDateTime,
  expiresAt: z.preprocess((v) => (v === "" || v === undefined ? null : v), riyadhDateTime.nullable()),
  requiresAck: flag,
};
const announcementRefine = <T extends { audienceKind: AudienceKind; audienceIds: string[] }>(
  v: T,
  ctx: z.RefinementCtx,
) => {
  if (v.audienceKind !== "tenant" && v.audienceIds.length === 0)
    ctx.addIssue({ code: "custom", message: VG.audience, path: ["audienceIds"] });
};
const expiryAfterPublish = (v: { publishAt: Date; expiresAt: Date | null }) =>
  v.expiresAt === null || v.expiresAt > v.publishAt;

export const announcementCreateInput = z
  .object(announcementFields)
  .superRefine(announcementRefine)
  .refine(expiryAfterPublish, { error: VO.dateOrder, path: ["expiresAt"] });
export type AnnouncementCreateInput = z.infer<typeof announcementCreateInput>;

export const announcementUpdateInput = z
  .object({ announcementId: uuid, expectedVersion, ...announcementFields })
  .superRefine(announcementRefine)
  .refine(expiryAfterPublish, { error: VO.dateOrder, path: ["expiresAt"] });
export type AnnouncementUpdateInput = z.infer<typeof announcementUpdateInput>;

export const announcementIdInput = z.object({ announcementId: uuid });

/** The audience as stored. */
export function audienceOf(v: { audienceKind: AudienceKind; audienceIds: string[] }): AnnouncementAudience {
  return v.audienceKind === "tenant" ? { kind: "tenant" } : { kind: v.audienceKind, ids: [...new Set(v.audienceIds)] };
}

// --- Profile change requests (D65) --------------------------------------------------------------

export const PROFILE_CHANGE_SECTIONS = ["contact", "emergency_contacts", "dependants"] as const;
export type ProfileChangeSection = (typeof PROFILE_CHANGE_SECTIONS)[number];

const contactChange = z.object({
  section: z.literal("contact"),
  mobile: optional(phone),
  personalEmail: optional(email),
  address: orgAddress,
  maritalStatus: optional(z.enum(MARITAL_STATUSES, { error: V.invalid })),
  note,
});
const emergencyContactsChange = z.object({
  section: z.literal("emergency_contacts"),
  contacts: z
    .array(
      z.object({
        name: text(120),
        relationship: text(60),
        phone,
        isPrimary: z.boolean().default(false),
      }),
    )
    .max(5, { error: V.invalid }),
  note,
});
const dependantsChange = z.object({
  section: z.literal("dependants"),
  /** The whole list: existing dependants keep their ID (and the identity number HR recorded). */
  dependants: z
    .array(
      z.object({
        id: optional(uuid),
        nameAr: text(120),
        nameEn: text(120),
        relationship: text(60),
        birthDate: optional(isoDate),
      }),
    )
    .max(15, { error: V.invalid }),
  note,
});

export const profileChangeInput = z.discriminatedUnion("section", [
  contactChange,
  emergencyContactsChange,
  dependantsChange,
]);
export type ProfileChangeInput = z.infer<typeof profileChangeInput>;

// --- Bulk approval (D67) and team reports (D68) ---------------------------------------------------

/** Subject types that can be approved together (D67). */
export const BULK_APPROVABLE_SUBJECTS = ["leave_request", "attendance_correction", "overtime"] as const;

export const bulkApproveInput = z.object({
  taskIds: z.preprocess(
    (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]),
    z.array(uuid).min(1, { error: V.required }).max(50, { error: V.invalid }),
  ),
});

/** A team report covers at most 92 days (a quarter). */
export const TEAM_REPORT_MAX_DAYS = 92;
export const teamReportQuery = z
  .object({ from: isoDate, to: isoDate })
  .refine((v) => v.from <= v.to, { error: VO.dateOrder, path: ["to"] })
  .refine(
    (v) => (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000 < TEAM_REPORT_MAX_DAYS,
    { error: VG.range, path: ["to"] },
  );
export type TeamReportQuery = z.infer<typeof teamReportQuery>;
