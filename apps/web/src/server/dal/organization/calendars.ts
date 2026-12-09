import "server-only";
import { type PresetHoliday, saudiHolidayPreset } from "@dmhr/business-logic";
import type { DbClient, Tx } from "@dmhr/database";
import type { HolidayInput, HolidayPresetInput, WorkCalendarInput } from "@dmhr/validation";
import { audit, diff } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { companyTarget, findCompany, lockCompany } from "./scope";

const CALENDAR = "org.calendar.manage" as const;
const CALENDAR_VIEW = "org.calendar.view" as const;
const day = (d: Date) => d.toISOString().slice(0, 10);
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);

export type CalendarRow = {
  id: string;
  nameAr: string;
  nameEn: string;
  /** null: the company's work week. */
  workWeekOverride: number[] | null;
  isDefault: boolean;
  active: boolean;
  branchCount: number;
};

export type HolidayRow = {
  id: string;
  dateFrom: string;
  dateTo: string;
  nameAr: string;
  nameEn: string;
  kind: "public" | "company";
  sourcePresetCode: string | null;
};

export async function listCalendars(
  db: DbClient,
  ctx: TenantContext,
  companyId: string,
): Promise<{ companyWorkWeek: number[]; calendars: CalendarRow[] }> {
  requirePermission(ctx, CALENDAR_VIEW);
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, companyId);
    requirePermission(ctx, CALENDAR_VIEW, companyTarget(company.id));
    const rows = await tx.workCalendar.findMany({
      where: { tenantId: ctx.tenantId, companyId: company.id },
      include: { _count: { select: { branches: { where: { active: true } } } } },
      orderBy: [{ isDefault: "desc" }, { active: "desc" }, { createdAt: "asc" }],
    });
    return {
      companyWorkWeek: company.workWeek,
      calendars: rows.map((c) => ({
        id: c.id,
        nameAr: c.nameAr,
        nameEn: c.nameEn,
        workWeekOverride: c.workWeekOverride.length > 0 ? c.workWeekOverride : null,
        isDefault: c.isDefault,
        active: c.active,
        branchCount: c._count.branches,
      })),
    };
  });
}

async function findCalendar(tx: Tx, tenantId: string, id: string) {
  const cal = await tx.workCalendar.findFirst({ where: { tenantId, id } });
  if (!cal) throw new DomainError("NOT_FOUND");
  return cal;
}

/** One calendar with its holidays in a Gregorian year. */
export async function getCalendar(
  db: DbClient,
  ctx: TenantContext,
  workCalendarId: string,
  year: number,
): Promise<CalendarRow & { companyId: string; holidays: HolidayRow[] }> {
  requirePermission(ctx, CALENDAR_VIEW);
  return inTenant(db, ctx, async (tx) => {
    const cal = await findCalendar(tx, ctx.tenantId, workCalendarId);
    requirePermission(ctx, CALENDAR_VIEW, companyTarget(cal.companyId));
    const branchCount = await tx.branch.count({
      where: { tenantId: ctx.tenantId, workCalendarId: cal.id, active: true },
    });
    const holidays = await tx.holiday.findMany({
      where: {
        tenantId: ctx.tenantId,
        workCalendarId: cal.id,
        dateFrom: { lte: utc(`${year}-12-31`) },
        dateTo: { gte: utc(`${year}-01-01`) },
      },
      orderBy: { dateFrom: "asc" },
    });
    return {
      id: cal.id,
      companyId: cal.companyId,
      nameAr: cal.nameAr,
      nameEn: cal.nameEn,
      workWeekOverride: cal.workWeekOverride.length > 0 ? cal.workWeekOverride : null,
      isDefault: cal.isDefault,
      active: cal.active,
      branchCount,
      holidays: holidays.map((h) => ({
        id: h.id,
        dateFrom: day(h.dateFrom),
        dateTo: day(h.dateTo),
        nameAr: h.nameAr,
        nameEn: h.nameEn,
        kind: h.kind,
        sourcePresetCode: h.sourcePresetCode,
      })),
    };
  });
}

/**
 * Creates or updates a calendar. Each company has exactly one default calendar (branches
 * without their own use it): making another the default moves the mark, and the default
 * can't be unmarked directly.
 */
export async function saveCalendar(
  db: DbClient,
  ctx: TenantContext,
  input: WorkCalendarInput,
): Promise<{ workCalendarId: string }> {
  requirePermission(ctx, CALENDAR);
  return inTenant(db, ctx, async (tx) => {
    const company = await findCompany(tx, ctx.tenantId, input.companyId);
    requirePermission(ctx, CALENDAR, companyTarget(company.id));
    await lockCompany(tx, ctx.tenantId, company.id);
    const fields = {
      nameAr: input.nameAr,
      nameEn: input.nameEn,
      workWeekOverride: input.workWeekOverride ?? [],
    };
    const before = input.workCalendarId ? await findCalendar(tx, ctx.tenantId, input.workCalendarId) : null;
    if (before && before.companyId !== company.id) throw new DomainError("NOT_FOUND");
    if (before?.isDefault && !input.isDefault) throw new DomainError("BUSINESS_RULE", "errors.calendar.needsDefault");
    if (input.isDefault && before && !before.active) throw new DomainError("BUSINESS_RULE", "errors.calendar.inactive");
    if (input.isDefault && !before?.isDefault) {
      await tx.workCalendar.updateMany({
        where: { tenantId: ctx.tenantId, companyId: company.id, isDefault: true },
        data: { isDefault: false, updatedBy: ctx.userId },
      });
    }
    if (!before) {
      const created = await tx.workCalendar.create({
        data: {
          tenantId: ctx.tenantId,
          companyId: company.id,
          ...fields,
          isDefault: input.isDefault,
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "work_calendar.create",
        entityType: "work_calendar",
        entityId: created.id,
        changes: { ...fields, isDefault: input.isDefault },
      });
      return { workCalendarId: created.id };
    }
    await tx.workCalendar.update({
      where: { id: before.id },
      data: { ...fields, isDefault: input.isDefault, updatedBy: ctx.userId },
    });
    const changes = diff(before as unknown as Record<string, unknown>, { ...fields, isDefault: input.isDefault });
    if (Object.keys(changes).length > 0) {
      await audit(tx, ctx, {
        action: "work_calendar.update",
        entityType: "work_calendar",
        entityId: before.id,
        changes,
      });
    }
    return { workCalendarId: before.id };
  });
}

/** The default calendar and calendars used by active branches stay active. */
export async function setCalendarActive(
  db: DbClient,
  ctx: TenantContext,
  input: { id: string; active: boolean },
): Promise<void> {
  requirePermission(ctx, CALENDAR);
  await inTenant(db, ctx, async (tx) => {
    const cal = await findCalendar(tx, ctx.tenantId, input.id);
    requirePermission(ctx, CALENDAR, companyTarget(cal.companyId));
    if (cal.active === input.active) return;
    if (!input.active) {
      if (cal.isDefault) throw new DomainError("BUSINESS_RULE", "errors.calendar.isDefault");
      const used = await tx.branch.count({ where: { tenantId: ctx.tenantId, workCalendarId: cal.id, active: true } });
      if (used > 0) throw new DomainError("BUSINESS_RULE", "errors.org.inUse", { count: used });
    }
    await tx.workCalendar.update({ where: { id: cal.id }, data: { active: input.active, updatedBy: ctx.userId } });
    await audit(tx, ctx, {
      action: input.active ? "work_calendar.reactivate" : "work_calendar.deactivate",
      entityType: "work_calendar",
      entityId: cal.id,
      changes: { active: [cal.active, input.active] },
    });
  });
}

// ---------------------------------------------------------------------------------------
// Holidays: no overlaps in one calendar (checked under a calendar lock, backed by the
// holiday_no_overlap exclusion constraint).
// ---------------------------------------------------------------------------------------

async function lockCalendar(tx: Tx, ctx: TenantContext, workCalendarId: string) {
  const cal = await findCalendar(tx, ctx.tenantId, workCalendarId);
  requirePermission(ctx, CALENDAR, companyTarget(cal.companyId));
  await tx.$queryRaw`SELECT id FROM work_calendar WHERE id = ${cal.id}::uuid FOR UPDATE`;
  return cal;
}

async function overlapping(
  tx: Tx,
  tenantId: string,
  workCalendarId: string,
  from: string,
  to: string,
  exceptId?: string,
) {
  return tx.holiday.findFirst({
    where: {
      tenantId,
      workCalendarId,
      dateFrom: { lte: utc(to) },
      dateTo: { gte: utc(from) },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true, nameAr: true, nameEn: true, sourcePresetCode: true },
  });
}

export async function saveHoliday(
  db: DbClient,
  ctx: TenantContext,
  input: HolidayInput,
): Promise<{ holidayId: string }> {
  requirePermission(ctx, CALENDAR);
  return inTenant(db, ctx, async (tx) => {
    const cal = await lockCalendar(tx, ctx, input.workCalendarId);
    const clash = await overlapping(tx, ctx.tenantId, cal.id, input.dateFrom, input.dateTo, input.holidayId);
    if (clash) {
      throw new DomainError("BUSINESS_RULE", "errors.holiday.overlap", { nameAr: clash.nameAr, nameEn: clash.nameEn });
    }
    const fields = {
      dateFrom: utc(input.dateFrom),
      dateTo: utc(input.dateTo),
      nameAr: input.nameAr,
      nameEn: input.nameEn,
      kind: input.kind,
    };
    const logged = { ...fields, dateFrom: input.dateFrom, dateTo: input.dateTo };
    if (!input.holidayId) {
      const created = await tx.holiday.create({
        data: {
          tenantId: ctx.tenantId,
          workCalendarId: cal.id,
          ...fields,
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
        select: { id: true },
      });
      await audit(tx, ctx, { action: "holiday.create", entityType: "holiday", entityId: created.id, changes: logged });
      return { holidayId: created.id };
    }
    const before = await tx.holiday.findFirst({
      where: { tenantId: ctx.tenantId, id: input.holidayId, workCalendarId: cal.id },
    });
    if (!before) throw new DomainError("NOT_FOUND");
    await tx.holiday.update({ where: { id: before.id }, data: { ...fields, updatedBy: ctx.userId } });
    const changes = diff(
      { ...before, dateFrom: day(before.dateFrom), dateTo: day(before.dateTo) } as unknown as Record<string, unknown>,
      logged,
    );
    if (Object.keys(changes).length > 0) {
      await audit(tx, ctx, { action: "holiday.update", entityType: "holiday", entityId: before.id, changes });
    }
    return { holidayId: before.id };
  });
}

/** Holidays are plain calendar entries: deleting one is allowed (and audited). */
export async function deleteHoliday(db: DbClient, ctx: TenantContext, holidayId: string): Promise<void> {
  requirePermission(ctx, CALENDAR);
  await inTenant(db, ctx, async (tx) => {
    const h = await tx.holiday.findFirst({
      where: { tenantId: ctx.tenantId, id: holidayId },
      include: { workCalendar: { select: { companyId: true } } },
    });
    if (!h) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, CALENDAR, companyTarget(h.workCalendar.companyId));
    await tx.holiday.delete({ where: { id: h.id } });
    await audit(tx, ctx, {
      action: "holiday.delete",
      entityType: "holiday",
      entityId: h.id,
      changes: { nameEn: [h.nameEn, null], dateFrom: [day(h.dateFrom), null], dateTo: [day(h.dateTo), null] },
    });
  });
}

export type PresetProposal = PresetHoliday & {
  /** Already in the calendar (same preset, overlapping dates): saving skips it. */
  imported: boolean;
  /** Overlaps another holiday in the calendar: change the dates or skip it. */
  clashesWith: { nameAr: string; nameEn: string } | null;
};

/**
 * The Saudi preset for a year (D43), for HR to review. Hijri-based dates are estimates from
 * the Umm al-Qura calendar until announced; HR confirms or changes each before saving.
 */
export async function proposeHolidayPreset(
  db: DbClient,
  ctx: TenantContext,
  input: { workCalendarId: string; year: number },
): Promise<PresetProposal[]> {
  requirePermission(ctx, CALENDAR);
  return inTenant(db, ctx, async (tx) => {
    const cal = await findCalendar(tx, ctx.tenantId, input.workCalendarId);
    requirePermission(ctx, CALENDAR, companyTarget(cal.companyId));
    const proposals: PresetProposal[] = [];
    for (const h of saudiHolidayPreset(input.year)) {
      const clash = await overlapping(tx, ctx.tenantId, cal.id, h.dateFrom, h.dateTo);
      const imported = clash?.sourcePresetCode === h.presetCode;
      proposals.push({
        ...h,
        imported,
        clashesWith: clash && !imported ? { nameAr: clash.nameAr, nameEn: clash.nameEn } : null,
      });
    }
    return proposals;
  });
}

/**
 * Saves the reviewed preset (D43). Each holiday is added unless the same preset holiday is
 * already there; one that overlaps a different holiday stops the save with its name.
 */
export async function saveHolidayPreset(
  db: DbClient,
  ctx: TenantContext,
  input: HolidayPresetInput,
): Promise<{ added: number; skipped: number }> {
  requirePermission(ctx, CALENDAR);
  return inTenant(db, ctx, async (tx) => {
    const cal = await lockCalendar(tx, ctx, input.workCalendarId);
    let added = 0;
    let skipped = 0;
    for (const h of input.holidays) {
      if (!h.dateFrom.startsWith(`${input.year}-`)) throw new DomainError("BUSINESS_RULE", "errors.holiday.wrongYear");
      const clash = await overlapping(tx, ctx.tenantId, cal.id, h.dateFrom, h.dateTo);
      if (clash?.sourcePresetCode === h.presetCode) {
        skipped += 1;
        continue;
      }
      if (clash) {
        throw new DomainError("BUSINESS_RULE", "errors.holiday.overlap", {
          nameAr: clash.nameAr,
          nameEn: clash.nameEn,
        });
      }
      await tx.holiday.create({
        data: {
          tenantId: ctx.tenantId,
          workCalendarId: cal.id,
          dateFrom: utc(h.dateFrom),
          dateTo: utc(h.dateTo),
          nameAr: h.nameAr,
          nameEn: h.nameEn,
          kind: "public",
          sourcePresetCode: h.presetCode,
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
      });
      added += 1;
    }
    await audit(tx, ctx, {
      action: "holiday.import_preset",
      entityType: "work_calendar",
      entityId: cal.id,
      changes: {
        year: input.year,
        added,
        skipped,
        holidays: input.holidays.map((h) => ({ code: h.presetCode, from: h.dateFrom, to: h.dateTo })),
      },
    });
    return { added, skipped };
  });
}
