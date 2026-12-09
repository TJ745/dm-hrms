import "server-only";
import { addDays, normalizeShift } from "@dmhr/business-logic";
import type { DbClient, Prisma, Tx } from "@dmhr/database";
import type { PermissionCode } from "@dmhr/permissions";
import type { RotationInput, ShiftCreateInput, ShiftUpdateInput, ShiftVersionInput } from "@dmhr/validation";
import { audit, diff } from "../../audit";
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
import { recalculate } from "./access";

/**
 * Shifts and rotation patterns (MODULES H). A shift belongs to a company; its times and rules
 * are versions from a date, so past days keep the version that applied then. Rotation
 * patterns can't change their days once used: a new pattern is made instead.
 */

const SCHEDULE_READERS: readonly PermissionCode[] = ["schedule.view"];

export type ShiftVersionView = {
  id: string;
  effectiveFrom: string;
  segments: { start: string; end: string }[];
  breaks: { minutes: number; paid: boolean; start: string | null }[];
  scheduledMinutes: number;
  graceLateMin: number | null;
  graceEarlyMin: number | null;
  graceMode: "threshold" | "deductible" | null;
  minOvertimeMin: number | null;
  earlyCheckinCounts: boolean | null;
  inEffect: boolean;
  future: boolean;
};

export type ShiftRow = {
  id: string;
  companyId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  type: "fixed" | "night" | "split";
  active: boolean;
  version: number;
  /** The version in effect today, else the first one to come. */
  current: ShiftVersionView | null;
};

export type ShiftDetail = ShiftRow & { versions: ShiftVersionView[] };

type VersionRow = Prisma.ShiftVersionGetPayload<object>;

function versionView(v: VersionRow, today: string, currentId: string | null): ShiftVersionView {
  return {
    id: v.id,
    effectiveFrom: iso(v.effectiveFrom),
    segments: v.segments as ShiftVersionView["segments"],
    breaks: v.breaks as ShiftVersionView["breaks"],
    scheduledMinutes: v.scheduledMinutes,
    graceLateMin: v.graceLateMin,
    graceEarlyMin: v.graceEarlyMin,
    graceMode: v.graceMode,
    minOvertimeMin: v.minOvertimeMin,
    earlyCheckinCounts: v.earlyCheckinCounts,
    inEffect: v.id === currentId,
    future: iso(v.effectiveFrom) > today,
  };
}

/** Versions newest first → the one in effect today (or the first to come). */
function currentOf(versions: readonly VersionRow[], today: string): VersionRow | null {
  return versions.find((v) => iso(v.effectiveFrom) <= today) ?? versions.at(-1) ?? null;
}

/** Shifts of the companies in the member's schedule reach. */
export async function listShifts(db: DbClient, ctx: TenantContext, companyId?: string): Promise<ShiftRow[]> {
  requireAny(ctx, SCHEDULE_READERS);
  return inTenant(db, ctx, async (tx) => {
    const companies = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, SCHEDULE_READERS));
    const today = todayOf(ctx);
    const rows = await tx.shift.findMany({
      where: {
        tenantId: ctx.tenantId,
        ...(companyId ? { companyId } : {}),
        ...(companies ? { companyId: companyId && companies.includes(companyId) ? companyId : { in: companies } } : {}),
      },
      include: { versions: { orderBy: { effectiveFrom: "desc" } } },
      orderBy: [{ active: "desc" }, { code: "asc" }],
    });
    return rows.map(({ versions, ...s }) => {
      const current = currentOf(versions, today);
      return {
        id: s.id,
        companyId: s.companyId,
        code: s.code,
        nameAr: s.nameAr,
        nameEn: s.nameEn,
        type: s.type,
        active: s.active,
        version: s.version,
        current: current ? versionView(current, today, current.id) : null,
      };
    });
  });
}

export async function getShift(db: DbClient, ctx: TenantContext, shiftId: string): Promise<ShiftDetail> {
  requireAny(ctx, SCHEDULE_READERS);
  return inTenant(db, ctx, async (tx) => {
    const s = await tx.shift.findFirst({
      where: { tenantId: ctx.tenantId, id: shiftId },
      include: { versions: { orderBy: { effectiveFrom: "desc" } } },
    });
    if (!s) throw new DomainError("NOT_FOUND");
    await requireCompanyReach(tx, ctx, s.companyId);
    const today = todayOf(ctx);
    const current = currentOf(s.versions, today);
    return {
      id: s.id,
      companyId: s.companyId,
      code: s.code,
      nameAr: s.nameAr,
      nameEn: s.nameEn,
      type: s.type,
      active: s.active,
      version: s.version,
      current: current ? versionView(current, today, current.id) : null,
      versions: s.versions.map((v) => versionView(v, today, current?.id ?? null)),
    };
  });
}

/** Schedule readers see the shifts of companies their scope touches. */
async function requireCompanyReach(tx: Tx, ctx: TenantContext, companyId: string) {
  const companies = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, SCHEDULE_READERS));
  if (companies && !companies.includes(companyId)) throw new DomainError("NOT_FOUND");
}

type Definition = Pick<
  ShiftVersionInput,
  "segments" | "breaks" | "graceLateMin" | "graceEarlyMin" | "graceMode" | "minOvertimeMin" | "earlyCheckinCounts"
>;

/** The stored version of a definition, with its scheduled minutes. Errors land on the form. */
function versionData(type: "fixed" | "night" | "split", def: Definition) {
  const normal = normalizeShift({ type, segments: def.segments, breaks: def.breaks });
  if (!normal.ok) {
    const field =
      normal.error === "errors.shifts.breakOutside" || normal.error === "errors.shifts.breaksTooLong"
        ? "breaks"
        : "segments";
    throw new DomainError("VALIDATION", undefined, undefined, { [field]: [normal.error] });
  }
  return {
    segments: def.segments.map((s) => ({ start: s.start, end: s.end })) as Prisma.InputJsonValue,
    breaks: def.breaks.map((b) => ({ minutes: b.minutes, paid: b.paid, start: b.start })) as Prisma.InputJsonValue,
    scheduledMinutes: normal.shift.scheduledMinutes,
    graceLateMin: def.graceLateMin,
    graceEarlyMin: def.graceEarlyMin,
    graceMode: def.graceMode,
    minOvertimeMin: def.minOvertimeMin,
    earlyCheckinCounts: def.earlyCheckinCounts,
  };
}

const describeDef = (def: Definition) => ({
  segments: def.segments.map((s) => `${s.start}-${s.end}`).join(", "),
  breaks: def.breaks.map((b) => `${b.minutes}${b.paid ? " paid" : ""}${b.start ? ` @${b.start}` : ""}`).join(", "),
});

export async function createShift(db: DbClient, ctx: TenantContext, input: ShiftCreateInput): Promise<{ id: string }> {
  requirePermission(ctx, "shift.manage", companyTarget(input.companyId));
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    if (!company.active) throw new DomainError("BUSINESS_RULE", "errors.org.inactiveReference");
    const data = versionData(input.type, input);
    try {
      const shift = await tx.shift.create({
        data: {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          code: input.code,
          nameAr: input.nameAr,
          nameEn: input.nameEn,
          type: input.type,
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
        select: { id: true },
      });
      await tx.shiftVersion.create({
        data: {
          tenantId: ctx.tenantId,
          shiftId: shift.id,
          effectiveFrom: day(input.effectiveFrom),
          ...data,
          createdBy: ctx.userId,
        },
      });
      await audit(tx, ctx, {
        action: "shift.create",
        entityType: "shift",
        entityId: shift.id,
        changes: {
          code: input.code,
          type: input.type,
          effectiveFrom: input.effectiveFrom,
          ...describeDef(input),
          scheduledMinutes: data.scheduledMinutes,
        },
      });
      return shift;
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
      throw error;
    }
  });
}

async function shiftForManage(tx: Tx, ctx: TenantContext, shiftId: string, lock = false) {
  requirePermission(ctx, "shift.manage");
  if (lock)
    await tx.$queryRaw`SELECT id FROM shift WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${shiftId}::uuid FOR UPDATE`;
  const s = await tx.shift.findFirst({ where: { tenantId: ctx.tenantId, id: shiftId } });
  if (!s) throw new DomainError("NOT_FOUND");
  requirePermission(ctx, "shift.manage", companyTarget(s.companyId));
  return s;
}

export async function updateShift(db: DbClient, ctx: TenantContext, input: ShiftUpdateInput): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const s = await shiftForManage(tx, ctx, input.shiftId, true);
    if (input.expectedVersion !== undefined && input.expectedVersion !== s.version) throw new DomainError("CONFLICT");
    const next = { nameAr: input.nameAr, nameEn: input.nameEn, active: input.active };
    const changes = diff({ nameAr: s.nameAr, nameEn: s.nameEn, active: s.active }, next);
    if (Object.keys(changes).length === 0) return;
    await tx.shift.update({
      where: { id: s.id },
      data: { ...next, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, { action: "shift.update", entityType: "shift", entityId: s.id, changes });
  });
}

/**
 * New times or rules from a date, today or later (MODULES H: a change is a new version). Days
 * already calculated from that date are recalculated for the employees using the shift.
 */
export async function addShiftVersion(
  db: DbClient,
  ctx: TenantContext,
  input: ShiftVersionInput,
): Promise<{ id: string }> {
  return inTenant(db, ctx, async (tx) => {
    const s = await shiftForManage(tx, ctx, input.shiftId, true);
    const today = todayOf(ctx);
    if (input.effectiveFrom < today)
      throw new DomainError("VALIDATION", undefined, undefined, { effectiveFrom: ["errors.shifts.versionInPast"] });
    const data = versionData(s.type, input);
    let id: string;
    try {
      ({ id } = await tx.shiftVersion.create({
        data: {
          tenantId: ctx.tenantId,
          shiftId: s.id,
          effectiveFrom: day(input.effectiveFrom),
          ...data,
          createdBy: ctx.userId,
        },
        select: { id: true },
      }));
    } catch (error) {
      if (isUniqueViolation(error))
        throw new DomainError("CONFLICT", "errors.shifts.versionExists", undefined, {
          effectiveFrom: ["errors.shifts.versionExists"],
        });
      throw error;
    }
    await tx.shift.update({ where: { id: s.id }, data: { updatedBy: ctx.userId, version: { increment: 1 } } });
    await audit(tx, ctx, {
      action: "shift.version_add",
      entityType: "shift",
      entityId: s.id,
      changes: {
        versionId: id,
        effectiveFrom: input.effectiveFrom,
        ...describeDef(input),
        scheduledMinutes: data.scheduledMinutes,
      },
    });
    await recalculateUsers(tx, ctx, s.id, input.effectiveFrom);
    return { id };
  });
}

/** Withdraws a version that hasn't started; a shift keeps at least one version. */
export async function deleteShiftVersion(db: DbClient, ctx: TenantContext, versionId: string): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const v = await tx.shiftVersion.findFirst({ where: { tenantId: ctx.tenantId, id: versionId } });
    if (!v) throw new DomainError("NOT_FOUND");
    const s = await shiftForManage(tx, ctx, v.shiftId, true);
    if (iso(v.effectiveFrom) <= todayOf(ctx)) throw new DomainError("BUSINESS_RULE", "errors.shifts.versionStarted");
    if ((await tx.shiftVersion.count({ where: { tenantId: ctx.tenantId, shiftId: s.id } })) <= 1)
      throw new DomainError("BUSINESS_RULE", "errors.shifts.lastVersion");
    await tx.shiftVersion.delete({ where: { id: v.id } });
    await tx.shift.update({ where: { id: s.id }, data: { updatedBy: ctx.userId, version: { increment: 1 } } });
    await audit(tx, ctx, {
      action: "shift.version_delete",
      entityType: "shift",
      entityId: s.id,
      changes: { versionId: v.id, effectiveFrom: iso(v.effectiveFrom) },
    });
  });
}

/** Employees whose schedule names the shift from `from` on (assignments, patterns, overrides). */
async function recalculateUsers(tx: Tx, ctx: TenantContext, shiftId: string, from: string) {
  const to = addDays(todayOf(ctx), 1);
  if (from > to) return;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT a.employee_id::text AS id
      FROM schedule_assignment a
      LEFT JOIN rotation_pattern r ON r.tenant_id = a.tenant_id AND r.id = a.rotation_id
     WHERE a.tenant_id = ${ctx.tenantId}::uuid
       AND (a.effective_to IS NULL OR a.effective_to > ${from}::date)
       AND (a.shift_id = ${shiftId}::uuid
            OR a.weekly_template @> jsonb_build_array(${shiftId}::text)
            OR r.days @> jsonb_build_array(${shiftId}::text))
    UNION
    SELECT DISTINCT o.employee_id::text FROM schedule_override o
     WHERE o.tenant_id = ${ctx.tenantId}::uuid AND o.shift_id = ${shiftId}::uuid AND o.date >= ${from}::date`;
  for (const { id } of rows) await recalculate(tx, ctx, id, from, to);
}

// --- Rotation patterns ------------------------------------------------------------------------

export type RotationRow = {
  id: string;
  companyId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  days: (string | null)[];
  active: boolean;
  version: number;
  inUse: boolean;
};

export async function listRotations(db: DbClient, ctx: TenantContext, companyId?: string): Promise<RotationRow[]> {
  requireAny(ctx, SCHEDULE_READERS);
  return inTenant(db, ctx, async (tx) => {
    const companies = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, SCHEDULE_READERS));
    const rows = await tx.rotationPattern.findMany({
      where: {
        tenantId: ctx.tenantId,
        ...(companyId ? { companyId } : {}),
        ...(companies ? { companyId: companyId && companies.includes(companyId) ? companyId : { in: companies } } : {}),
      },
      include: { _count: { select: { assignments: true } } },
      orderBy: [{ active: "desc" }, { code: "asc" }],
    });
    return rows.map((r) => ({
      id: r.id,
      companyId: r.companyId,
      code: r.code,
      nameAr: r.nameAr,
      nameEn: r.nameEn,
      days: (r.days as (string | null)[]).map((d) => d ?? null),
      active: r.active,
      version: r.version,
      inUse: r._count.assignments > 0,
    }));
  });
}

export async function assertShiftsOfCompany(
  tx: Tx,
  tenantId: string,
  companyId: string,
  ids: readonly (string | null)[],
  field: string,
) {
  const wanted = [...new Set(ids.filter((d): d is string => d !== null))];
  if (wanted.length === 0) return;
  const found = await tx.shift.count({ where: { tenantId, companyId, id: { in: wanted }, active: true } });
  if (found !== wanted.length)
    throw new DomainError("VALIDATION", undefined, undefined, { [field]: ["errors.shifts.unknownShift"] });
}

export async function saveRotation(db: DbClient, ctx: TenantContext, input: RotationInput): Promise<{ id: string }> {
  requirePermission(ctx, "shift.manage", companyTarget(input.companyId));
  return inTenant(db, ctx, async (tx) => {
    await findCompany(tx, ctx.tenantId, input.companyId);
    await assertShiftsOfCompany(tx, ctx.tenantId, input.companyId, input.days, "days");
    const fields = { nameAr: input.nameAr, nameEn: input.nameEn, active: input.active };
    try {
      if (!input.rotationId) {
        const r = await tx.rotationPattern.create({
          data: {
            tenantId: ctx.tenantId,
            companyId: input.companyId,
            code: input.code,
            ...fields,
            days: input.days as Prisma.InputJsonValue,
            cycleDays: input.days.length,
            createdBy: ctx.userId,
            updatedBy: ctx.userId,
          },
          select: { id: true },
        });
        await audit(tx, ctx, {
          action: "rotation.create",
          entityType: "rotation_pattern",
          entityId: r.id,
          changes: {
            code: input.code,
            cycleDays: input.days.length,
            days: input.days.map((d) => d ?? "rest").join(","),
          },
        });
        return r;
      }
      await tx.$queryRaw`SELECT id FROM rotation_pattern WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${input.rotationId}::uuid FOR UPDATE`;
      const r = await tx.rotationPattern.findFirst({
        where: { tenantId: ctx.tenantId, id: input.rotationId },
        include: { _count: { select: { assignments: true } } },
      });
      if (!r || r.companyId !== input.companyId) throw new DomainError("NOT_FOUND");
      if (input.expectedVersion !== undefined && input.expectedVersion !== r.version) throw new DomainError("CONFLICT");
      const before = (r.days as (string | null)[]).map((d) => d ?? null);
      const daysChanged = JSON.stringify(before) !== JSON.stringify(input.days);
      if (daysChanged && r._count.assignments > 0)
        throw new DomainError("BUSINESS_RULE", "errors.shifts.rotationInUse");
      const changes = {
        ...diff(
          { code: r.code, nameAr: r.nameAr, nameEn: r.nameEn, active: r.active },
          { code: input.code, ...fields },
        ),
        ...(daysChanged
          ? { days: [before.map((d) => d ?? "rest").join(","), input.days.map((d) => d ?? "rest").join(",")] }
          : {}),
      };
      if (Object.keys(changes).length === 0) return { id: r.id };
      await tx.rotationPattern.update({
        where: { id: r.id },
        data: {
          code: input.code,
          ...fields,
          ...(daysChanged ? { days: input.days as Prisma.InputJsonValue, cycleDays: input.days.length } : {}),
          updatedBy: ctx.userId,
          version: { increment: 1 },
        },
      });
      await audit(tx, ctx, { action: "rotation.update", entityType: "rotation_pattern", entityId: r.id, changes });
      return { id: r.id };
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("BUSINESS_RULE", "errors.org.codeTaken");
      throw error;
    }
  });
}
