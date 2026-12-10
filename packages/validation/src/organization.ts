import { z } from "zod";
import { checkbox, uuid, V } from "./common";
import { crNumber, VB, vatNumber } from "./billing";

/** Phase 7 error keys (errors.validation.*). */
export const VO = {
  orgCode: "errors.validation.orgCode",
  prefix: "errors.validation.employeeNumberPrefix",
  timeZone: "errors.validation.timeZone",
  workWeek: "errors.validation.workWeek",
  latitude: "errors.validation.latitude",
  longitude: "errors.validation.longitude",
  range: "errors.validation.range",
  dateOrder: "errors.validation.dateOrder",
  date: "errors.validation.date",
  salaryBand: "errors.validation.salaryBand",
  holidayLength: "errors.validation.holidayLength",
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

export const nameAr = text(120);
export const nameEn = text(120);

/** Short codes for branches, departments, grades and the rest: letters, digits, "-" and "_". */
export const orgCode = z
  .string({ error: V.required })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,19}$/, { error: VO.orgCode });

/** A business date as entered: YYYY-MM-DD (DATABASE §1: business dates are `date`). */
export const isoDate = z
  .string({ error: V.required })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: VO.date })
  .refine(
    (v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v),
    {
      error: VO.date,
    },
  );

export const timeZone = z
  .string({ error: V.required })
  .trim()
  .refine(
    (v) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: v });
        return v.includes("/");
      } catch {
        return false;
      }
    },
    { error: VO.timeZone },
  );

/** Days of the week as 0 = Sunday … 6 = Saturday (DATABASE §3.4). */
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
export const workWeek = z
  .array(z.coerce.number().int().min(0).max(6), { error: VO.workWeek })
  .min(1, { error: VO.workWeek })
  .transform((days) => [...new Set(days)].sort((a, b) => a - b));
/** Saudi default: Sunday to Thursday (PRD §1, D3). */
export const SAUDI_WORK_WEEK = [0, 1, 2, 3, 4];

/** Address of a company or branch. Every part is optional; the formats match the national address. */
export const orgAddress = z.object({
  street: optional(text(200)),
  building: optional(
    z
      .string()
      .trim()
      .regex(/^\d{4}$/, { error: VB.buildingNumber }),
  ),
  district: optional(text(100)),
  city: optional(text(100)),
  postalCode: optional(
    z
      .string()
      .trim()
      .regex(/^\d{5}$/, { error: VB.postalCode }),
  ),
});
export type OrgAddress = z.infer<typeof orgAddress>;

/** A salary amount as typed (grade bands): up to 2 decimals, never a float (DATABASE §1). */
export const salaryAmount = z
  .string()
  .trim()
  .regex(/^\d{1,13}(\.\d{1,2})?$/, { error: VB.money });

const expectedVersion = z.coerce.number().int().positive().optional();

// --- Companies (MODULES B) -----------------------------------------------------------------

export const employeeNumberPrefix = z
  .string({ error: V.required })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{0,5}$/, { error: VO.prefix });

export const companyInput = z.object({
  companyId: uuid.optional(),
  expectedVersion,
  nameAr,
  nameEn,
  crNumber,
  vatNumber: optional(vatNumber),
  address: orgAddress,
  timezone: timeZone.default("Asia/Riyadh"),
  workWeek: workWeek.default(SAUDI_WORK_WEEK),
  fiscalYearStartMonth: int(1, 12).default(1),
  employeeNumberPrefix,
  /** Minimum digits after the prefix, zero-padded: E0001. */
  employeeNumberPadding: int(1, 8).default(4),
  /** The next number to give out. Fixed once the first number has been allocated. */
  employeeNumberNext: int(1, 99_999_999).default(1),
});
export type CompanyInput = z.infer<typeof companyInput>;

export const idInput = z.object({ id: uuid });
export const activeInput = z.object({ id: uuid, active: z.boolean() });

/** The logo (D44): PNG or JPG, up to 2 MB. */
export const LOGO_TYPES = ["image/png", "image/jpeg"] as const;
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const logoUploadInput = z.object({
  companyId: uuid,
  fileName: text(200),
  contentType: z.enum(LOGO_TYPES, { error: "errors.validation.logoType" }),
  size: z.coerce
    .number()
    .int()
    .min(1, { error: V.invalid })
    .max(LOGO_MAX_BYTES, { error: "errors.validation.logoSize" }),
});
export const logoConfirmInput = z.object({ companyId: uuid, fileId: uuid });

// --- Branches, geofences, QR stations --------------------------------------------------------

export const branchInput = z.object({
  branchId: uuid.optional(),
  expectedVersion,
  companyId: uuid,
  code: orgCode,
  nameAr,
  nameEn,
  /** Null: the company's time zone. */
  timezone: optional(timeZone),
  address: orgAddress,
  /** Null: the company's default calendar. */
  workCalendarId: optional(uuid),
});
export type BranchInput = z.infer<typeof branchInput>;

const coordinate = (limit: number, error: string) =>
  z.coerce
    .number({ error })
    .min(-limit, { error })
    .max(limit, { error })
    .refine((v) => Number.isFinite(v) && Math.round(v * 1e6) / 1e6 === v, { error });

export const geofenceInput = z.object({
  geofenceId: uuid.optional(),
  branchId: uuid,
  name: text(80),
  latitude: coordinate(90, VO.latitude),
  longitude: coordinate(180, VO.longitude),
  radiusM: int(20, 5000),
  /** CALCULATIONS §4.2: preset 50 m. */
  accuracyAllowanceM: int(0, 500).default(50),
});
export type GeofenceInput = z.infer<typeof geofenceInput>;

export const qrStationInput = z.object({
  qrStationId: uuid.optional(),
  branchId: uuid,
  name: text(80),
  /** CALCULATIONS §4.2: the kiosk code changes every 30 s (configurable). */
  rotationSeconds: int(15, 300).default(30),
});
export type QrStationInput = z.infer<typeof qrStationInput>;

// --- Structure (MODULES C) ------------------------------------------------------------------

export const departmentInput = z.object({
  departmentId: uuid.optional(),
  expectedVersion,
  companyId: uuid,
  parentId: optional(uuid),
  code: orgCode,
  nameAr,
  nameEn,
});
export type DepartmentInput = z.infer<typeof departmentInput>;
export const moveDepartmentInput = z.object({ departmentId: uuid, parentId: optional(uuid) });

export const teamInput = z.object({ teamId: uuid.optional(), departmentId: uuid, nameAr, nameEn });
export type TeamInput = z.infer<typeof teamInput>;

/** Designations (job titles) and employee categories: a code and two names per company. */
export const simpleOrgInput = z.object({ id: uuid.optional(), companyId: uuid, code: orgCode, nameAr, nameEn });
export type SimpleOrgInput = z.infer<typeof simpleOrgInput>;

export const gradeInput = z
  .object({
    gradeId: uuid.optional(),
    companyId: uuid,
    code: orgCode,
    nameAr,
    nameEn,
    rank: int(1, 999),
    salaryMin: optional(salaryAmount),
    salaryMax: optional(salaryAmount),
  })
  .refine((g) => g.salaryMin === null || g.salaryMax === null || Number(g.salaryMin) <= Number(g.salaryMax), {
    error: VO.salaryBand,
    path: ["salaryMax"],
  });
export type GradeInput = z.infer<typeof gradeInput>;

export const positionInput = z.object({
  positionId: uuid.optional(),
  companyId: uuid,
  departmentId: uuid,
  designationId: uuid,
  gradeId: optional(uuid),
  code: orgCode,
  nameAr,
  nameEn,
  headcount: int(1, 9999).default(1),
});
export type PositionInput = z.infer<typeof positionInput>;

// --- Work calendars and holidays ------------------------------------------------------------

export const workCalendarInput = z.object({
  workCalendarId: uuid.optional(),
  companyId: uuid,
  nameAr,
  nameEn,
  /** Null: the company's work week. */
  workWeekOverride: z.preprocess((v) => (Array.isArray(v) && v.length === 0 ? null : v), workWeek.nullable()),
  isDefault: checkbox,
});
export type WorkCalendarInput = z.infer<typeof workCalendarInput>;

export const HOLIDAY_KINDS = ["public", "company"] as const;
/** A holiday is a date range of at most 31 days. */
const MAX_HOLIDAY_DAYS = 31;
const daysBetween = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

const holidayFields = {
  dateFrom: isoDate,
  dateTo: isoDate,
  nameAr,
  nameEn,
};
const holidayOrder = <T extends { dateFrom: string; dateTo: string }>(h: T) => daysBetween(h.dateFrom, h.dateTo) >= 0;
const holidayLength = <T extends { dateFrom: string; dateTo: string }>(h: T) =>
  daysBetween(h.dateFrom, h.dateTo) < MAX_HOLIDAY_DAYS;

export const holidayInput = z
  .object({
    holidayId: uuid.optional(),
    workCalendarId: uuid,
    ...holidayFields,
    kind: z.enum(HOLIDAY_KINDS, { error: V.invalid }).default("company"),
  })
  .refine(holidayOrder, { error: VO.dateOrder, path: ["dateTo"] })
  .refine(holidayLength, { error: VO.holidayLength, path: ["dateTo"] });
export type HolidayInput = z.infer<typeof holidayInput>;

/** Saving reviewed preset holidays (D43): HR has confirmed or changed each date. */
export const holidayPresetInput = z.object({
  workCalendarId: uuid,
  year: int(2000, 2100),
  holidays: z
    .array(
      z
        .object({ presetCode: z.string().regex(/^sa\.[a-z_]+$/), ...holidayFields })
        .refine(holidayOrder, { error: VO.dateOrder, path: ["dateTo"] })
        .refine(holidayLength, { error: VO.holidayLength, path: ["dateTo"] }),
    )
    .min(1, { error: V.required }),
});
export type HolidayPresetInput = z.infer<typeof holidayPresetInput>;

// --- Onboarding (D42) ------------------------------------------------------------------------

export const SETUP_STEPS = ["company", "branches", "departments", "leave", "holidays", "admins"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
