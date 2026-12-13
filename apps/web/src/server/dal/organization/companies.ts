import "server-only";
import { canAdd, formatEmployeeNumber } from "@dmhr/business-logic";
import { BYTES_PER_GB, storedBytes } from "@dmhr/billing";
import { type DbClient, type Prisma, type Tx, uuidv7 } from "@dmhr/database";
import type { PermissionCode } from "@dmhr/permissions";
import { detectType, keyBelongsToTenant, matchesDeclared, objectKey } from "@dmhr/storage";
import {
  type CompanyInput,
  LOGO_MAX_BYTES,
  type OrgAddress,
  SETTINGS_AREAS,
  SETTINGS_DEFAULTS,
  SETTINGS_EPOCH,
  SETTINGS_SCHEMA_VERSION,
  type logoConfirmInput,
  type logoUploadInput,
  orgAddress,
} from "@dmhr/validation";
import type { z } from "zod";
import { audit, diff } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { scanUpload } from "../../malware";
import { DomainError } from "../../result";
import { storage } from "../../storage";
import { seedHrRequestTypes } from "../engagement/hr-request-presets";
import { seedLeavePresets } from "../leave/types";
import { seedPayrollPresets } from "../payroll/setup";
import { seedEosPreset } from "../settlements/rules";
import {
  companyTarget,
  findCompany,
  isUniqueViolation,
  lockTenant,
  reachCompanyIds,
  reachOf,
  requireAny,
} from "./scope";

/** Codes that open a company's admin pages (profile and settings). */
const COMPANY_READERS: readonly PermissionCode[] = ["company.view"];

/** Codes that show a company in the switcher and pickers: anyone who works on the organization. */
export const ORG_CODES: readonly PermissionCode[] = [
  "company.view",
  "branch.view",
  "org.structure.view",
  "org.calendar.view",
  "company.profile.manage",
  "company.settings.manage",
  "branch.manage",
  "kiosk.manage",
  "org.structure.manage",
  "org.calendar.manage",
  "org.chart.view",
];

/** A new company's first calendar (MODULES C): branches without their own use it. */
const DEFAULT_CALENDAR = { nameAr: "التقويم الرئيسي", nameEn: "Main calendar" };

export type CompanyOption = { id: string; nameAr: string; nameEn: string; active: boolean };

export type CompanyDetail = {
  id: string;
  version: number;
  nameAr: string;
  nameEn: string;
  crNumber: string;
  vatNumber: string | null;
  address: OrgAddress;
  currency: string;
  timezone: string;
  workWeek: number[];
  fiscalYearStartMonth: number;
  employeeNumberPrefix: string;
  employeeNumberPadding: number;
  employeeNumberNext: number;
  employeeNumbersLocked: boolean;
  /** The number the next employee gets, e.g. E0001. */
  nextEmployeeNumber: string;
  active: boolean;
  logo: { fileId: string; url: string; name: string } | null;
  createdAt: Date;
};

/** Stored addresses always parse; an unreadable one shows as empty rather than failing the page. */
export function readAddress(value: Prisma.JsonValue): OrgAddress {
  const parsed = orgAddress.safeParse(value ?? {});
  return parsed.success ? parsed.data : { street: null, building: null, district: null, city: null, postalCode: null };
}

/**
 * Companies for the switcher and pickers (names only): every company the member's
 * organization permissions touch. `role.assign` holders see all, to choose a role's scope.
 */
export async function companyOptions(db: DbClient, ctx: TenantContext): Promise<CompanyOption[]> {
  const everyCompany = allows(ctx, "role.assign");
  if (!everyCompany && !ORG_CODES.some((c) => allows(ctx, c))) return [];
  return inTenant(db, ctx, async (tx) => {
    const ids = everyCompany ? null : await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, ORG_CODES));
    return tx.company.findMany({
      where: { tenantId: ctx.tenantId, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, nameAr: true, nameEn: true, active: true },
      orderBy: [{ active: "desc" }, { createdAt: "asc" }],
    });
  });
}

export type CompanyRow = CompanyOption & {
  crNumber: string;
  employeeNumberPrefix: string;
  branchCount: number;
  departmentCount: number;
};

/** The companies page (MODULES B): companies the member manages the profile or settings of. */
export async function listCompanies(db: DbClient, ctx: TenantContext): Promise<CompanyRow[]> {
  requireAny(ctx, COMPANY_READERS);
  return inTenant(db, ctx, async (tx) => {
    const ids = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, COMPANY_READERS));
    const rows = await tx.company.findMany({
      where: { tenantId: ctx.tenantId, ...(ids ? { id: { in: ids } } : {}) },
      select: {
        id: true,
        nameAr: true,
        nameEn: true,
        active: true,
        crNumber: true,
        employeeNumberPrefix: true,
        _count: { select: { branches: { where: { active: true } }, departments: { where: { active: true } } } },
      },
      orderBy: [{ active: "desc" }, { createdAt: "asc" }],
    });
    return rows.map(({ _count, ...r }) => ({
      ...r,
      branchCount: _count.branches,
      departmentCount: _count.departments,
    }));
  });
}

export async function getCompany(db: DbClient, ctx: TenantContext, companyId: string): Promise<CompanyDetail> {
  requireAny(ctx, COMPANY_READERS);
  const c = await inTenant(db, ctx, async (tx) => {
    const company = await tx.company.findFirst({
      where: { tenantId: ctx.tenantId, id: companyId },
      include: {
        logoFile: { select: { id: true, storageKey: true, mimeType: true, originalName: true, state: true } },
      },
    });
    if (!company) throw new DomainError("NOT_FOUND");
    requireAny(ctx, COMPANY_READERS, companyTarget(company.id));
    return company;
  });
  const logoFile = c.logoFile?.state === "active" ? c.logoFile : null;
  return {
    id: c.id,
    version: c.version,
    nameAr: c.nameAr,
    nameEn: c.nameEn,
    crNumber: c.crNumber,
    vatNumber: c.vatNumber,
    address: readAddress(c.address),
    currency: c.currency,
    timezone: c.timezone,
    workWeek: c.workWeek,
    fiscalYearStartMonth: c.fiscalYearStartMonth,
    employeeNumberPrefix: c.employeeNumberPrefix,
    employeeNumberPadding: c.employeeNumberPadding,
    employeeNumberNext: c.employeeNumberNext,
    employeeNumbersLocked: c.employeeNumbersLocked,
    nextEmployeeNumber: formatEmployeeNumber(c.employeeNumberPrefix, c.employeeNumberNext, c.employeeNumberPadding),
    active: c.active,
    logo: logoFile
      ? {
          fileId: logoFile.id,
          name: logoFile.originalName,
          url: await logoUrl(ctx.tenantId, logoFile.storageKey, logoFile.mimeType),
        }
      : null,
    createdAt: c.createdAt,
  };
}

async function logoUrl(tenantId: string, key: string, mimeType: string): Promise<string> {
  if (!keyBelongsToTenant(key, tenantId)) throw new DomainError("NOT_FOUND");
  return storage().presignView(key, mimeType, 300);
}

/** Companies limit (PRD §4): checked when creating or reactivating, inside the transaction. */
async function assertCompanyCapacity(tx: Tx, ctx: TenantContext): Promise<void> {
  const limit = ctx.entitlements?.limits.companies ?? null;
  if (limit === null) return;
  await lockTenant(tx, ctx.tenantId);
  const used = await tx.company.count({ where: { tenantId: ctx.tenantId, active: true } });
  if (!canAdd(used, limit)) throw new DomainError("LIMIT_REACHED", "errors.limits.companies", { limit });
}

/** Friendly duplicate messages before the unique constraints answer (they still guard races). */
async function assertCompanyUnique(tx: Tx, ctx: TenantContext, input: CompanyInput, exceptId?: string) {
  const not = exceptId ? { id: { not: exceptId } } : {};
  const cr = await tx.company.findFirst({ where: { tenantId: ctx.tenantId, crNumber: input.crNumber, ...not } });
  if (cr) throw new DomainError("BUSINESS_RULE", "errors.company.crTaken");
  const prefix = await tx.company.findFirst({
    where: { tenantId: ctx.tenantId, employeeNumberPrefix: input.employeeNumberPrefix, ...not },
  });
  if (prefix) throw new DomainError("BUSINESS_RULE", "errors.company.prefixTaken");
}

const companyFields = (input: CompanyInput) => ({
  nameAr: input.nameAr,
  nameEn: input.nameEn,
  crNumber: input.crNumber,
  vatNumber: input.vatNumber,
  address: input.address as Prisma.InputJsonValue,
  timezone: input.timezone,
  workWeek: input.workWeek,
  fiscalYearStartMonth: input.fiscalYearStartMonth,
  employeeNumberPrefix: input.employeeNumberPrefix,
  employeeNumberPadding: input.employeeNumberPadding,
  employeeNumberNext: input.employeeNumberNext,
});

/**
 * Creates or updates a company (MODULES B). Creating needs `company.profile.manage` at tenant
 * scope and room under the companies limit; it also creates the first settings version of
 * every area (the Saudi presets, from SETTINGS_EPOCH) and the default work calendar.
 * Once an employee number has been given out, the number format can't change.
 */
export async function saveCompany(
  db: DbClient,
  ctx: TenantContext,
  input: CompanyInput,
): Promise<{ companyId: string }> {
  requirePermission(ctx, "company.profile.manage");
  try {
    return await inTenant(db, ctx, async (tx) => {
      if (!input.companyId) {
        requirePermission(ctx, "company.profile.manage", {});
        await assertCompanyCapacity(tx, ctx);
        await assertCompanyUnique(tx, ctx, input);
        const company = await tx.company.create({
          data: { tenantId: ctx.tenantId, ...companyFields(input), createdBy: ctx.userId, updatedBy: ctx.userId },
          select: { id: true },
        });
        await tx.companySettingVersion.createMany({
          data: SETTINGS_AREAS.map((area) => ({
            tenantId: ctx.tenantId,
            companyId: company.id,
            area,
            effectiveFrom: new Date(`${SETTINGS_EPOCH}T00:00:00Z`),
            settings: SETTINGS_DEFAULTS[area] as Prisma.InputJsonValue,
            schemaVersion: SETTINGS_SCHEMA_VERSION,
            createdBy: ctx.userId,
          })),
        });
        await tx.workCalendar.create({
          data: {
            tenantId: ctx.tenantId,
            companyId: company.id,
            ...DEFAULT_CALENDAR,
            workWeekOverride: [],
            isDefault: true,
            createdBy: ctx.userId,
            updatedBy: ctx.userId,
          },
        });
        // The Saudi leave presets (D54); they wait unused while the plan has no leave module.
        await seedLeavePresets(tx, ctx, company.id);
        await seedPayrollPresets(tx, ctx, company.id);
        await seedEosPreset(tx, ctx, company.id);
        await seedHrRequestTypes(tx, ctx, company.id);
        await audit(tx, ctx, {
          action: "company.create",
          entityType: "company",
          entityId: company.id,
          changes: { nameEn: [null, input.nameEn], crNumber: [null, input.crNumber] },
        });
        return { companyId: company.id };
      }

      const before = await findCompany(tx, ctx.tenantId, input.companyId);
      requirePermission(ctx, "company.profile.manage", companyTarget(before.id));
      if (input.expectedVersion !== undefined && input.expectedVersion !== before.version) {
        throw new DomainError("CONFLICT");
      }
      const next = companyFields(input);
      if (
        before.employeeNumbersLocked &&
        (next.employeeNumberPrefix !== before.employeeNumberPrefix ||
          next.employeeNumberPadding !== before.employeeNumberPadding ||
          next.employeeNumberNext !== before.employeeNumberNext)
      ) {
        throw new DomainError("BUSINESS_RULE", "errors.company.numbersLocked");
      }
      await assertCompanyUnique(tx, ctx, input, before.id);
      const updated = await tx.company.updateMany({
        where: { tenantId: ctx.tenantId, id: before.id, version: before.version },
        data: { ...next, updatedBy: ctx.userId, version: { increment: 1 } },
      });
      if (updated.count === 0) throw new DomainError("CONFLICT");
      const changes = diff(
        { ...before, address: readAddress(before.address) } as unknown as Record<string, unknown>,
        next as unknown as Record<string, unknown>,
      );
      if (Object.keys(changes).length > 0) {
        await audit(tx, ctx, { action: "company.update", entityType: "company", entityId: before.id, changes });
      }
      return { companyId: before.id };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.company.duplicate");
    throw error;
  }
}

/**
 * Deactivates or reactivates a company. Companies are never deleted (MODULES B); reactivating
 * counts against the companies limit. Phase 8 adds the active-employee rules for employees.
 */
export async function setCompanyActive(
  db: DbClient,
  ctx: TenantContext,
  input: { id: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, "company.profile.manage");
  await inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.id);
    requirePermission(ctx, "company.profile.manage", companyTarget(company.id));
    if (company.active === input.active) return;
    if (input.active) await assertCompanyCapacity(tx, ctx);
    await tx.company.update({
      where: { id: company.id },
      data: { active: input.active, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: input.active ? "company.reactivate" : "company.deactivate",
      entityType: "company",
      entityId: company.id,
      changes: { active: [company.active, input.active] },
    });
  });
}

// ---------------------------------------------------------------------------------------
// Logo (D44): PNG or JPG up to 2 MB, private, shown through a short-lived signed URL.
// ---------------------------------------------------------------------------------------

/** Storage limit (PRD §4): confirmed files plus uploads in flight, so parallel uploads can't overshoot. */
export async function assertStorageCapacity(tx: Tx, ctx: TenantContext, adding: number): Promise<void> {
  const limitGb = ctx.entitlements?.limits.storage_gb ?? null;
  if (limitGb === null) return;
  await lockTenant(tx, ctx.tenantId);
  const used = await storedBytes(tx, ctx.tenantId, true);
  if (used + adding > limitGb * BYTES_PER_GB) {
    throw new DomainError("LIMIT_REACHED", "errors.limits.storage", { limit: limitGb });
  }
}

/**
 * Step 1: a signed upload URL for the browser, with the type and size fixed in the signature.
 * The file is pending until confirmed; unconfirmed uploads are removed after 24 hours.
 */
export async function requestLogoUpload(
  db: DbClient,
  ctx: TenantContext,
  input: z.infer<typeof logoUploadInput>,
): Promise<{ fileId: string; uploadUrl: string }> {
  requirePermission(ctx, "company.profile.manage");
  const file = await inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    requirePermission(ctx, "company.profile.manage", companyTarget(company.id));
    await assertStorageCapacity(tx, ctx, input.size);
    const id = uuidv7();
    return tx.fileObject.create({
      data: {
        id,
        tenantId: ctx.tenantId,
        storageKey: objectKey(ctx.tenantId, "logos", id),
        originalName: input.fileName,
        mimeType: input.contentType,
        sizeBytes: input.size,
        purpose: "company_logo",
        uploadedBy: ctx.userId,
      },
      select: { id: true, storageKey: true },
    });
  });
  const uploadUrl = await storage().presignUpload(file.storageKey, input.contentType, input.size, 300);
  return { fileId: file.id, uploadUrl };
}

/**
 * Step 2: checks what was uploaded (size and magic bytes against the declared type, never the
 * browser's word) and makes it the company's logo. The previous logo is marked deleted and the
 * cleanup job removes its object. A file that fails the checks is discarded.
 */
export async function confirmLogo(
  db: DbClient,
  ctx: TenantContext,
  input: z.infer<typeof logoConfirmInput>,
): Promise<void> {
  requirePermission(ctx, "company.profile.manage");
  const pending = await inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    requirePermission(ctx, "company.profile.manage", companyTarget(company.id));
    const file = await tx.fileObject.findFirst({
      where: {
        tenantId: ctx.tenantId,
        id: input.fileId,
        purpose: "company_logo",
        state: "pending",
        uploadedBy: ctx.userId,
      },
      select: { id: true, storageKey: true, mimeType: true, sizeBytes: true },
    });
    if (!file) throw new DomainError("NOT_FOUND");
    return file;
  });

  const store = storage();
  const head = await store.head(pending.storageKey);
  if (!head) throw new DomainError("BUSINESS_RULE", "errors.files.notUploaded");
  const valid =
    head.size === pending.sizeBytes &&
    head.size <= LOGO_MAX_BYTES &&
    matchesDeclared(pending.mimeType, detectType(await store.readHead(pending.storageKey)));
  if (!valid) {
    await inTenant(db, ctx, (tx) =>
      tx.fileObject.updateMany({
        where: { tenantId: ctx.tenantId, id: pending.id, state: "pending" },
        data: { state: "deleted", deletedAt: ctx.now() },
      }),
    );
    await store.remove(pending.storageKey);
    throw new DomainError("BUSINESS_RULE", "errors.files.typeMismatch");
  }
  await scanUpload(db, ctx, pending, "company_logo");

  await inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    const activated = await tx.fileObject.updateMany({
      where: { tenantId: ctx.tenantId, id: pending.id, state: "pending" },
      data: { state: "active", confirmedAt: ctx.now() },
    });
    if (activated.count === 0) throw new DomainError("NOT_FOUND");
    if (company.logoFileId) {
      await tx.fileObject.updateMany({
        where: { tenantId: ctx.tenantId, id: company.logoFileId, state: "active" },
        data: { state: "deleted", deletedAt: ctx.now() },
      });
    }
    await tx.company.update({
      where: { id: company.id },
      data: { logoFileId: pending.id, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: "company.logo_set",
      entityType: "company",
      entityId: company.id,
      changes: { logoFileId: [company.logoFileId, pending.id] },
    });
  });
}

export async function removeLogo(db: DbClient, ctx: TenantContext, companyId: string): Promise<void> {
  requirePermission(ctx, "company.profile.manage");
  await inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, companyId);
    requirePermission(ctx, "company.profile.manage", companyTarget(company.id));
    if (!company.logoFileId) return;
    await tx.company.update({
      where: { id: company.id },
      data: { logoFileId: null, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await tx.fileObject.updateMany({
      where: { tenantId: ctx.tenantId, id: company.logoFileId, state: "active" },
      data: { state: "deleted", deletedAt: ctx.now() },
    });
    await audit(tx, ctx, {
      action: "company.logo_remove",
      entityType: "company",
      entityId: company.id,
      changes: { logoFileId: [company.logoFileId, null] },
    });
  });
}

// ---------------------------------------------------------------------------------------
// Employee numbers (D21, MODULES B)
// ---------------------------------------------------------------------------------------

/**
 * Gives out the company's next employee number inside the caller's transaction (Phase 8
 * calls it when creating an employee). The company row is locked, so concurrent creations
 * get consecutive numbers, and a rolled-back creation gives its number back: no gaps. The
 * first allocation locks the number format (trigger company_employee_number_guard).
 */
export async function allocateEmployeeNumber(tx: Tx, tenantId: string, companyId: string): Promise<string> {
  const [number] = await allocateEmployeeNumbers(tx, tenantId, companyId, 1);
  return number!;
}

/** Gives out `count` consecutive numbers at once (the Excel import), under the same lock. */
export async function allocateEmployeeNumbers(
  tx: Tx,
  tenantId: string,
  companyId: string,
  count: number,
): Promise<string[]> {
  if (count === 0) return [];
  const rows = await tx.$queryRaw<{ prefix: string; padding: number; next: number; active: boolean }[]>`
    SELECT employee_number_prefix AS prefix, employee_number_padding AS padding,
           employee_number_next AS next, active
      FROM company WHERE tenant_id = ${tenantId}::uuid AND id = ${companyId}::uuid FOR UPDATE`;
  const c = rows[0];
  if (!c) throw new DomainError("NOT_FOUND");
  if (!c.active) throw new DomainError("BUSINESS_RULE", "errors.company.inactive");
  await tx.company.update({
    where: { id: companyId },
    data: { employeeNumberNext: { increment: count }, employeeNumbersLocked: true },
  });
  return Array.from({ length: count }, (_, i) => formatEmployeeNumber(c.prefix, Number(c.next) + i, Number(c.padding)));
}
