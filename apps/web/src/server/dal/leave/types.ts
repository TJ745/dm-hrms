import "server-only";
import { SAUDI_ANNUAL_POLICY, SAUDI_LEAVE_TYPES } from "@dmhr/business-logic";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import type { PermissionCode } from "@dmhr/permissions";
import type { LeaveTypeCreateInput, LeaveTypeUpdateInput } from "@dmhr/validation";
import { audit, diff } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { day, todayOf } from "../employees/access";
import {
  companyTarget,
  findCompany,
  isUniqueViolation,
  reachCompanyIds,
  reachOf,
  requireAny,
} from "../organization/scope";

/**
 * Leave types (MODULES I). Each company has its own, starting from the Saudi presets (D54),
 * which HR can change. Types are deactivated, never deleted: requests and balances name them.
 */

export const LEAVE_CONFIG_READERS: readonly PermissionCode[] = [
  "leave.view",
  "leave.type.manage",
  "leave.policy.manage",
];

export type LeaveTypeRow = {
  id: string;
  companyId: string;
  code: string;
  presetCode: string | null;
  category: string;
  nameAr: string;
  nameEn: string;
  unit: "day" | "half_day" | "hour";
  counting: "working_days" | "calendar_days";
  paidPercent: number;
  tiers: { days: number; percent: number }[];
  tierYearBasis: "rolling" | "service" | "calendar" | null;
  usesBalance: boolean;
  requiresAttachment: boolean;
  allowAdvance: boolean;
  maxPerRequest: number | null;
  maxPerYear: number | null;
  minServiceMonths: number | null;
  gender: "male" | "female" | null;
  oncePerEmployment: boolean;
  active: boolean;
  version: number;
};

type TypeRecord = Prisma.LeaveTypeGetPayload<object>;

export type Eligibility = { minServiceMonths?: number; gender?: "male" | "female"; oncePerEmployment?: boolean };

export function eligibilityOf(value: Prisma.JsonValue): Eligibility {
  const v = (value ?? {}) as Record<string, unknown>;
  return {
    ...(typeof v.minServiceMonths === "number" ? { minServiceMonths: v.minServiceMonths } : {}),
    ...(v.gender === "male" || v.gender === "female" ? { gender: v.gender } : {}),
    ...(v.oncePerEmployment === true ? { oncePerEmployment: true } : {}),
  };
}

export function tiersOf(value: Prisma.JsonValue | null): { days: number; percent: number }[] {
  return Array.isArray(value) ? (value as { days: number; percent: number }[]) : [];
}

export function typeRow(t: TypeRecord): LeaveTypeRow {
  const e = eligibilityOf(t.eligibility);
  return {
    id: t.id,
    companyId: t.companyId,
    code: t.code,
    presetCode: t.presetCode,
    category: t.category,
    nameAr: t.nameAr,
    nameEn: t.nameEn,
    unit: t.unit,
    counting: t.counting,
    paidPercent: t.paidPercent,
    tiers: tiersOf(t.payTiers),
    tierYearBasis: t.tierYearBasis,
    usesBalance: t.usesBalance,
    requiresAttachment: t.requiresAttachment,
    allowAdvance: t.allowAdvance,
    maxPerRequest: t.maxPerRequest === null ? null : Number(t.maxPerRequest),
    maxPerYear: t.maxPerYear === null ? null : Number(t.maxPerYear),
    minServiceMonths: e.minServiceMonths ?? null,
    gender: e.gender ?? null,
    oncePerEmployment: e.oncePerEmployment ?? false,
    active: t.active,
    version: t.version,
  };
}

/** Companies whose leave configuration the member may read; null: every company. */
export async function configCompanies(tx: Tx, ctx: TenantContext): Promise<string[] | null> {
  requireAny(ctx, LEAVE_CONFIG_READERS);
  return reachCompanyIds(tx, ctx, await reachOf(tx, ctx, LEAVE_CONFIG_READERS));
}

export async function listLeaveTypes(
  db: DbClient,
  ctx: TenantContext,
  opts: { companyId?: string | null } = {},
): Promise<LeaveTypeRow[]> {
  return inTenant(db, ctx, async (tx) => {
    const companies = await configCompanies(tx, ctx);
    if (opts.companyId && companies && !companies.includes(opts.companyId)) return [];
    const rows = await tx.leaveType.findMany({
      where: {
        tenantId: ctx.tenantId,
        ...(opts.companyId ? { companyId: opts.companyId } : companies ? { companyId: { in: companies } } : {}),
      },
      orderBy: [{ active: "desc" }, { code: "asc" }],
    });
    return rows.map(typeRow);
  });
}

export async function getLeaveType(db: DbClient, ctx: TenantContext, leaveTypeId: string): Promise<LeaveTypeRow> {
  return inTenant(db, ctx, async (tx) => {
    const companies = await configCompanies(tx, ctx);
    const t = await tx.leaveType.findFirst({ where: { tenantId: ctx.tenantId, id: leaveTypeId } });
    if (!t || (companies && !companies.includes(t.companyId))) throw new DomainError("NOT_FOUND");
    return typeRow(t);
  });
}

type TypeFields = Omit<LeaveTypeUpdateInput, "leaveTypeId" | "expectedVersion" | "active">;

function typeData(input: TypeFields) {
  const eligibility: Eligibility = {
    ...(input.minServiceMonths !== null ? { minServiceMonths: input.minServiceMonths } : {}),
    ...(input.gender ? { gender: input.gender } : {}),
    ...(input.oncePerEmployment ? { oncePerEmployment: true } : {}),
  };
  const tiers = input.tiers.length > 0 ? input.tiers : null;
  if (input.unit === "hour" && !input.usesBalance)
    throw new DomainError("VALIDATION", undefined, undefined, { usesBalance: ["errors.leave.hourNeedsBalance"] });
  if (tiers && input.usesBalance)
    throw new DomainError("VALIDATION", undefined, undefined, { tiers: ["errors.leave.tiersWithBalance"] });
  return {
    nameAr: input.nameAr,
    nameEn: input.nameEn,
    unit: input.unit,
    counting: input.counting,
    paidPercent: input.paidPercent,
    payTiers: tiers ? (tiers as Prisma.InputJsonValue) : Prisma.DbNull,
    tierYearBasis: tiers ? input.tierYearBasis : null,
    usesBalance: input.usesBalance,
    requiresAttachment: input.requiresAttachment,
    allowAdvance: input.allowAdvance,
    maxPerRequest: input.maxPerRequest,
    maxPerYear: input.maxPerYear,
    eligibility: eligibility as Prisma.InputJsonValue,
  };
}

const describeType = (d: ReturnType<typeof typeData>) => ({
  ...d,
  payTiers: d.payTiers === Prisma.DbNull ? null : JSON.stringify(d.payTiers),
  eligibility: JSON.stringify(d.eligibility),
});

export async function createLeaveType(
  db: DbClient,
  ctx: TenantContext,
  input: LeaveTypeCreateInput,
): Promise<{ id: string }> {
  requirePermission(ctx, "leave.type.manage", companyTarget(input.companyId));
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    if (!company.active) throw new DomainError("BUSINESS_RULE", "errors.leave.companyInactive");
    const data = typeData(input);
    try {
      const t = await tx.leaveType.create({
        data: {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          code: input.code,
          category: input.category,
          ...data,
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "leave_type.create",
        entityType: "leave_type",
        entityId: t.id,
        changes: { code: input.code, category: input.category, ...describeType(data) },
      });
      return t;
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
      throw error;
    }
  });
}

export async function updateLeaveType(db: DbClient, ctx: TenantContext, input: LeaveTypeUpdateInput): Promise<void> {
  requirePermission(ctx, "leave.type.manage");
  await inTenant(db, ctx, async (tx) => {
    await tx.$queryRaw`SELECT id FROM leave_type WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${input.leaveTypeId}::uuid FOR UPDATE`;
    const t = await tx.leaveType.findFirst({ where: { tenantId: ctx.tenantId, id: input.leaveTypeId } });
    if (!t) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, "leave.type.manage", companyTarget(t.companyId));
    if (input.expectedVersion !== undefined && input.expectedVersion !== t.version) throw new DomainError("CONFLICT");
    const data = typeData(input);
    // The unit and the balance switch decide what the ledger's numbers mean: fixed once used.
    if (data.unit !== t.unit || data.usesBalance !== t.usesBalance) {
      const used =
        (await tx.leaveRequest.count({ where: { tenantId: ctx.tenantId, leaveTypeId: t.id } })) +
        (await tx.leaveLedgerEntry.count({ where: { tenantId: ctx.tenantId, leaveTypeId: t.id } }));
      if (used > 0) throw new DomainError("BUSINESS_RULE", "errors.leave.typeInUse");
    }
    const before = describeType(typeData({ ...typeRow(t), tiers: tiersOf(t.payTiers) }));
    const after = describeType(data);
    const changes = diff(
      { ...before, active: t.active } as Record<string, unknown>,
      {
        ...after,
        active: input.active,
      } as Record<string, unknown>,
    );
    if (Object.keys(changes).length === 0) return;
    await tx.leaveType.update({
      where: { id: t.id },
      data: { ...data, active: input.active, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, { action: "leave_type.update", entityType: "leave_type", entityId: t.id, changes });
  });
}

/**
 * The Saudi presets of a new company (D54): every leave type, and the standard annual-leave
 * policy for the whole company from today. Runs in the company's create transaction.
 */
export async function seedLeavePresets(tx: Tx, ctx: TenantContext, companyId: string): Promise<void> {
  await tx.leaveType.createMany({
    data: SAUDI_LEAVE_TYPES.map((p) => ({
      tenantId: ctx.tenantId,
      companyId,
      code: p.code,
      presetCode: p.code,
      category: p.category,
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      unit: p.unit,
      counting: p.counting,
      paidPercent: p.paidPercent,
      payTiers: p.payTiers ? (p.payTiers as Prisma.InputJsonValue) : Prisma.DbNull,
      tierYearBasis: p.tierYearBasis,
      usesBalance: p.usesBalance,
      requiresAttachment: p.requiresAttachment,
      allowAdvance: p.allowAdvance,
      maxPerRequest: p.maxPerRequest,
      maxPerYear: p.maxPerYear,
      eligibility: p.eligibility as Prisma.InputJsonValue,
      active: p.active,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    })),
  });
  const annual = await tx.leaveType.findFirstOrThrow({
    where: { tenantId: ctx.tenantId, companyId, code: "ANNUAL" },
    select: { id: true },
  });
  const policy = await tx.leavePolicy.create({
    data: {
      tenantId: ctx.tenantId,
      companyId,
      leaveTypeId: annual.id,
      code: SAUDI_ANNUAL_POLICY.code,
      nameAr: SAUDI_ANNUAL_POLICY.nameAr,
      nameEn: SAUDI_ANNUAL_POLICY.nameEn,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    },
    select: { id: true },
  });
  const today = day(todayOf(ctx));
  await tx.leavePolicyVersion.create({
    data: {
      tenantId: ctx.tenantId,
      policyId: policy.id,
      effectiveFrom: today,
      accrualMethod: SAUDI_ANNUAL_POLICY.accrualMethod,
      entitlementSteps: SAUDI_ANNUAL_POLICY.entitlementSteps as unknown as Prisma.InputJsonValue,
      carryForwardCap: SAUDI_ANNUAL_POLICY.carryForwardCap,
      carryExpiryMonths: SAUDI_ANNUAL_POLICY.carryExpiryMonths,
      excessAction: SAUDI_ANNUAL_POLICY.excessAction,
      encashmentAllowed: SAUDI_ANNUAL_POLICY.encashmentAllowed,
      createdBy: ctx.userId,
    },
  });
  await tx.leavePolicyAssignment.create({
    data: {
      tenantId: ctx.tenantId,
      policyId: policy.id,
      leaveTypeId: annual.id,
      companyId,
      targetType: "company",
      effectiveFrom: today,
      createdBy: ctx.userId,
    },
  });
}

/** The companies whose leave setup the member can read (types, policies), oldest first. */
export async function leaveCompanyOptions(
  db: DbClient,
  ctx: TenantContext,
): Promise<{ id: string; nameAr: string; nameEn: string }[]> {
  return inTenant(db, ctx, async (tx) => {
    const companies = await configCompanies(tx, ctx);
    return tx.company.findMany({
      where: { tenantId: ctx.tenantId, active: true, ...(companies ? { id: { in: companies } } : {}) },
      select: { id: true, nameAr: true, nameEn: true },
      orderBy: { createdAt: "asc" },
    });
  });
}
