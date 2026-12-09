import "server-only";
import { localDate } from "@dmhr/business-logic";
import type { DbClient, Prisma, Tx } from "@dmhr/database";
import type { FeatureCode } from "@dmhr/permissions";
import {
  SETTINGS_AREA_FEATURE,
  SETTINGS_AREAS,
  SETTINGS_SCHEMA_VERSION,
  type SettingsArea,
  type SettingsOf,
  type SettingsVersionInput,
  parseSettings,
} from "@dmhr/validation";
import { ZodError } from "zod";
import { audit } from "../../audit";
import { type TenantContext, inTenant, requireFeature, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { companyTarget, findCompany } from "./scope";

export type SettingsVersion = {
  id: string;
  effectiveFrom: string;
  settings: Record<string, unknown>;
  /** The version in effect today (in the company's time zone). */
  current: boolean;
  /** Starts after today: may still be deleted. Earlier versions are history. */
  future: boolean;
  createdAt: Date;
};

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Settings areas whose module is in the plan (MODULES B; `general` comes with organization). */
export function enabledSettingsAreas(ctx: TenantContext): SettingsArea[] {
  return SETTINGS_AREAS.filter((a) => ctx.access.enabledModules.has(SETTINGS_AREA_FEATURE[a] as FeatureCode));
}

function gate(
  ctx: TenantContext,
  area: SettingsArea,
  code: "company.view" | "company.settings.manage" = "company.settings.manage",
) {
  requirePermission(ctx, code);
  requireFeature(ctx, SETTINGS_AREA_FEATURE[area] as FeatureCode);
}

/** One area's versions, newest first, with the current and future ones marked. */
export async function listSettingsVersions(
  db: DbClient,
  ctx: TenantContext,
  companyId: string,
  area: SettingsArea,
): Promise<{ today: string; versions: SettingsVersion[] }> {
  gate(ctx, area, "company.view");
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, companyId);
    requirePermission(ctx, "company.view", companyTarget(company.id));
    const today = localDate(ctx.now(), company.timezone);
    const rows = await tx.companySettingVersion.findMany({
      where: { tenantId: ctx.tenantId, companyId: company.id, area },
      orderBy: { effectiveFrom: "desc" },
    });
    const currentId = rows.find((r) => day(r.effectiveFrom) <= today)?.id;
    return {
      today,
      versions: rows.map((r) => ({
        id: r.id,
        effectiveFrom: day(r.effectiveFrom),
        settings: r.settings as Record<string, unknown>,
        current: r.id === currentId,
        future: day(r.effectiveFrom) > today,
        createdAt: r.createdAt,
      })),
    };
  });
}

/**
 * The settings of one area in effect on a date (YYYY-MM-DD), for the calculations of later
 * phases. Runs in the caller's transaction; the caller has authorized the work.
 */
export async function settingsOn<A extends SettingsArea>(
  tx: Tx,
  tenantId: string,
  companyId: string,
  area: A,
  date: string,
): Promise<SettingsOf<A>> {
  const row = await tx.companySettingVersion.findFirst({
    where: { tenantId, companyId, area, effectiveFrom: { lte: new Date(`${date}T00:00:00Z`) } },
    orderBy: { effectiveFrom: "desc" },
    select: { settings: true },
  });
  if (!row) throw new DomainError("NOT_FOUND");
  return parseSettings(area, row.settings);
}

/** Zod issues of a settings document → a VALIDATION error with field paths under `settings.`. */
function settingsValidationError(error: ZodError): DomainError {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const field = ["settings", ...issue.path].join(".");
    (fieldErrors[field] ??= []).push(issue.message.startsWith("errors.") ? issue.message : "errors.validation.invalid");
  }
  return new DomainError("VALIDATION", "errors.validation.summary", undefined, fieldErrors);
}

/**
 * Adds a version effective from today or later (MODULES B). Versions in effect can't change:
 * a change starts a new version. A future version on the same date is replaced; one that
 * already started today means the change takes effect tomorrow or later.
 */
export async function addSettingsVersion(
  db: DbClient,
  ctx: TenantContext,
  input: SettingsVersionInput,
): Promise<{ versionId: string }> {
  gate(ctx, input.area);
  let settings: Record<string, unknown>;
  try {
    settings = parseSettings(input.area, input.settings) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ZodError) throw settingsValidationError(error);
    throw error;
  }
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    requirePermission(ctx, "company.settings.manage", companyTarget(company.id));
    const today = localDate(ctx.now(), company.timezone);
    if (input.effectiveFrom < today) throw new DomainError("BUSINESS_RULE", "errors.settings.pastDate");
    const effectiveFrom = new Date(`${input.effectiveFrom}T00:00:00Z`);
    const sameDay = await tx.companySettingVersion.findFirst({
      where: { tenantId: ctx.tenantId, companyId: company.id, area: input.area, effectiveFrom },
      select: { id: true, settings: true },
    });
    if (sameDay) {
      if (input.effectiveFrom <= today) throw new DomainError("BUSINESS_RULE", "errors.settings.startedToday");
      await tx.companySettingVersion.delete({ where: { id: sameDay.id } });
    }
    const created = await tx.companySettingVersion.create({
      data: {
        tenantId: ctx.tenantId,
        companyId: company.id,
        area: input.area,
        effectiveFrom,
        settings: settings as Prisma.InputJsonValue,
        schemaVersion: SETTINGS_SCHEMA_VERSION,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "company_settings.add_version",
      entityType: "company",
      entityId: company.id,
      changes: {
        area: input.area,
        effectiveFrom: input.effectiveFrom,
        settings: [sameDay?.settings ?? null, settings],
      },
    });
    return { versionId: created.id };
  });
}

/** Deletes a version that hasn't started yet. Versions in effect are history (trigger-enforced too). */
export async function deleteSettingsVersion(db: DbClient, ctx: TenantContext, versionId: string): Promise<void> {
  requirePermission(ctx, "company.settings.manage");
  await inTenant(db, ctx, async (tx) => {
    const v = await tx.companySettingVersion.findFirst({
      where: { tenantId: ctx.tenantId, id: versionId },
      include: { company: { select: { id: true, timezone: true } } },
    });
    if (!v) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, "company.settings.manage", companyTarget(v.companyId));
    requireFeature(ctx, SETTINGS_AREA_FEATURE[v.area] as FeatureCode);
    if (day(v.effectiveFrom) <= localDate(ctx.now(), v.company.timezone)) {
      throw new DomainError("BUSINESS_RULE", "errors.settings.inEffect");
    }
    await tx.companySettingVersion.delete({ where: { id: v.id } });
    await audit(tx, ctx, {
      action: "company_settings.delete_version",
      entityType: "company",
      entityId: v.companyId,
      changes: { area: v.area, effectiveFrom: day(v.effectiveFrom), settings: [v.settings, null] },
    });
  });
}
