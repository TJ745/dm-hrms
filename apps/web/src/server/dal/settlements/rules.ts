import "server-only";
import { type EosRules, EXIT_TYPE_CODES, SAUDI_EOS_PRESET_CODE, SAUDI_EOS_RULES } from "@dmhr/business-logic";
import { type DbClient, type Prisma, type Tx } from "@dmhr/database";
import type { PermissionCode } from "@dmhr/permissions";
import type { EosVersionInput } from "@dmhr/validation";
import { rulesOf } from "@dmhr/attendance";
import { audit } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { day, iso, todayOf } from "../employees/access";
import {
  companyTarget,
  findCompany,
  isUniqueViolation,
  reachCompanyIds,
  reachOf,
  requireAny,
} from "../organization/scope";

/**
 * End-of-service rule sets (MODULES L; D12). Each company starts with the Saudi preset; a
 * `eos.ruleset.manage` holder copies a set to edit it, adds versions from a date and chooses
 * which set is active. Versions never change, so a settlement keeps the rules it was calculated
 * with, and a locked statement never changes (AC2).
 */

export const EOS_RULE_READERS: readonly PermissionCode[] = ["eos.ruleset.manage", "settlement.view"];
const PRESET_FROM = "2000-01-01";

const json = (v: unknown) => v as Prisma.InputJsonValue;

/** A new company's rule set: the Saudi preset, active. */
export async function seedEosPreset(tx: Tx, ctx: TenantContext, companyId: string): Promise<void> {
  const set = await tx.eosRuleSet.create({
    data: {
      tenantId: ctx.tenantId,
      companyId,
      nameAr: "نظام العمل السعودي",
      nameEn: "Saudi Labor Law",
      sourcePresetCode: SAUDI_EOS_PRESET_CODE,
      active: true,
    },
  });
  await tx.eosRuleSetVersion.create({ data: versionData(ctx, set.id, PRESET_FROM, SAUDI_EOS_RULES) });
}

function versionData(ctx: TenantContext, ruleSetId: string, effectiveFrom: string, rules: EosRules) {
  return {
    tenantId: ctx.tenantId,
    ruleSetId,
    effectiveFrom: day(effectiveFrom),
    tiers: json(rules.tiers),
    exitFactors: json(rules.exitFactors),
    excludedUnpaidLeaveThresholdDays: rules.excludedUnpaidLeaveThresholdDays,
    noticeDaysEmployee: rules.noticeDays.employee,
    noticeDaysEmployer: rules.noticeDays.employer,
    createdBy: ctx.userId,
  };
}

export async function eosCompanies(tx: Tx, ctx: TenantContext) {
  requireAny(ctx, EOS_RULE_READERS);
  return reachCompanyIds(tx, ctx, await reachOf(tx, ctx, EOS_RULE_READERS));
}

export async function eosCompanyOptions(db: DbClient, ctx: TenantContext) {
  return inTenant(db, ctx, async (tx) => {
    const ids = await eosCompanies(tx, ctx);
    return tx.company.findMany({
      where: { tenantId: ctx.tenantId, active: true, ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, nameAr: true, nameEn: true },
      orderBy: { nameEn: "asc" },
    });
  });
}

export type EosVersionView = { id: string; effectiveFrom: string; rules: EosRules };
export type EosRuleSetView = {
  id: string;
  nameAr: string;
  nameEn: string;
  preset: boolean;
  active: boolean;
  version: number;
  versions: EosVersionView[];
};

export async function listRuleSets(db: DbClient, ctx: TenantContext, companyId: string): Promise<EosRuleSetView[]> {
  return inTenant(db, ctx, async (tx) => {
    const ids = await eosCompanies(tx, ctx);
    if (ids && !ids.includes(companyId)) throw new DomainError("NOT_FOUND");
    await findCompany(tx, ctx.tenantId, companyId);
    const sets = await tx.eosRuleSet.findMany({
      where: { tenantId: ctx.tenantId, companyId },
      include: { versions: { orderBy: { effectiveFrom: "desc" } } },
      orderBy: [{ active: "desc" }, { createdAt: "asc" }],
    });
    return sets.map((s) => ({
      id: s.id,
      nameAr: s.nameAr,
      nameEn: s.nameEn,
      preset: s.sourcePresetCode !== null,
      active: s.active,
      version: s.version,
      versions: s.versions.map((v) => ({ id: v.id, effectiveFrom: iso(v.effectiveFrom), rules: rulesOf(v) })),
    }));
  });
}

async function managedSet(tx: Tx, ctx: TenantContext, ruleSetId: string, lock = false) {
  requirePermission(ctx, "eos.ruleset.manage");
  if (lock)
    await tx.$queryRaw`SELECT id FROM eos_rule_set WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${ruleSetId}::uuid FOR UPDATE`;
  const set = await tx.eosRuleSet.findFirst({ where: { tenantId: ctx.tenantId, id: ruleSetId } });
  if (!set) throw new DomainError("NOT_FOUND");
  requirePermission(ctx, "eos.ruleset.manage", companyTarget(set.companyId));
  return set;
}

/** A copy of a set to edit (D12): inactive, with the copied set's versions. */
export async function copyRuleSet(
  db: DbClient,
  ctx: TenantContext,
  input: { ruleSetId: string; nameAr: string; nameEn: string },
): Promise<{ id: string }> {
  return inTenant(db, ctx, async (tx) => {
    const source = await managedSet(tx, ctx, input.ruleSetId);
    const versions = await tx.eosRuleSetVersion.findMany({
      where: { tenantId: ctx.tenantId, ruleSetId: source.id },
    });
    const copy = await tx.eosRuleSet.create({
      data: {
        tenantId: ctx.tenantId,
        companyId: source.companyId,
        nameAr: input.nameAr,
        nameEn: input.nameEn,
        active: false,
      },
    });
    await tx.eosRuleSetVersion.createMany({
      data: versions.map((v) => versionData(ctx, copy.id, iso(v.effectiveFrom), rulesOf(v))),
    });
    await audit(tx, ctx, {
      action: "eos_rule_set.copy",
      entityType: "eos_rule_set",
      entityId: copy.id,
      changes: { from: source.id, nameAr: input.nameAr, nameEn: input.nameEn },
    });
    return { id: copy.id };
  });
}

/** Makes a set the company's active one; settlements calculated from now on use it. */
export async function activateRuleSet(
  db: DbClient,
  ctx: TenantContext,
  input: { ruleSetId: string; expectedVersion?: number },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const set = await managedSet(tx, ctx, input.ruleSetId, true);
    if (input.expectedVersion !== undefined && input.expectedVersion !== set.version) throw new DomainError("CONFLICT");
    if (set.active) return;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`eos-rule-set:${set.companyId}`}))::text`;
    const previous = await tx.eosRuleSet.findFirst({
      where: { tenantId: ctx.tenantId, companyId: set.companyId, active: true },
      select: { id: true },
    });
    if (previous)
      await tx.eosRuleSet.update({ where: { id: previous.id }, data: { active: false, version: { increment: 1 } } });
    await tx.eosRuleSet.update({ where: { id: set.id }, data: { active: true, version: { increment: 1 } } });
    await audit(tx, ctx, {
      action: "eos_rule_set.activate",
      entityType: "eos_rule_set",
      entityId: set.id,
      changes: { active: [false, true], previous: previous?.id ?? null },
    });
  });
}

/** The rules from a date (today or later: what was calculated before keeps its rules). */
export async function addRuleVersion(db: DbClient, ctx: TenantContext, input: EosVersionInput): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const set = await managedSet(tx, ctx, input.ruleSetId);
    if (set.sourcePresetCode) throw new DomainError("BUSINESS_RULE", "errors.settlements.presetReadOnly");
    if (input.effectiveFrom < todayOf(ctx))
      throw new DomainError("VALIDATION", undefined, undefined, { effectiveFrom: ["errors.payroll.pastDate"] });
    const rules: EosRules = {
      tiers: [
        { upToYears: input.firstYears, months: String(input.firstMonths) },
        { upToYears: null, months: String(input.laterMonths) },
      ],
      exitFactors: Object.fromEntries(EXIT_TYPE_CODES.map((t) => [t, input[`factor_${t}`]])) as EosRules["exitFactors"],
      excludedUnpaidLeaveThresholdDays: input.excludedUnpaidLeaveThresholdDays,
      noticeDays: { employee: input.noticeDaysEmployee, employer: input.noticeDaysEmployer },
    };
    try {
      await tx.eosRuleSetVersion.create({ data: versionData(ctx, set.id, input.effectiveFrom, rules) });
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.payroll.versionExists");
      throw error;
    }
    await tx.eosRuleSet.update({ where: { id: set.id }, data: { version: { increment: 1 } } });
    await audit(tx, ctx, {
      action: "eos_rule_set.version",
      entityType: "eos_rule_set",
      entityId: set.id,
      changes: { effectiveFrom: input.effectiveFrom, rules },
    });
  });
}
