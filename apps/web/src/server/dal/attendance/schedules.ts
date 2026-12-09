import "server-only";
import { type DayPlan, planDaysFor } from "@dmhr/attendance";
import { addDays } from "@dmhr/business-logic";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import { SCHEDULE_ASSIGN_MAX, type ScheduleAssignInput, type ScheduleOverrideInput } from "@dmhr/validation";
import { audit } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { day, iso, listFilter, may, positionsOf, positionsSql, todayOf } from "../employees/access";
import { fullNameAr, fullNameEn } from "../employees/employees";
import { notify } from "../notifications";
import { branchTarget, departmentSubtree, departmentTarget, isUniqueViolation } from "../organization/scope";
import { managedEmployee, readableEmployee, recalculate, recalculateEach, selfEmployeeId } from "./access";
import { assertShiftsOfCompany } from "./shifts";

/**
 * Schedules (MODULES H): who works when. An assignment covers a date range on a layer (base,
 * or seasonal such as Ramadan); a new one takes its dates from whatever was there, splitting or
 * trimming it, so an employee always has one schedule per layer and date. One-day overrides
 * and holidays sit on top. Affected days are recalculated, and employees are told about
 * changes that reach today or later.
 */

const FAR = "9999-12-31";

export type AssignResult = { employees: number };

/** Employees placed (today) in a branch, or in a department and its sub-departments. */
async function employeesPlacedIn(
  tx: Tx,
  ctx: TenantContext,
  where: { branchId: string } | { departmentIds: string[] },
): Promise<string[]> {
  const cond =
    "branchId" in where
      ? Prisma.sql`p.branch_id = ${where.branchId}::uuid`
      : Prisma.sql`p.department_id = ANY(${where.departmentIds}::uuid[])`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))})
    SELECT e.id::text AS id FROM employee e JOIN p ON p.employee_id = e.id
     WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.deleted_at IS NULL AND e.status <> 'exited' AND ${cond}
     ORDER BY e.employee_number`;
  return rows.map((r) => r.id);
}

async function targetEmployees(tx: Tx, ctx: TenantContext, input: ScheduleAssignInput): Promise<string[]> {
  if (input.target === "employees") return input.employeeIds;
  if (input.target === "branch") {
    const b = await tx.branch.findFirst({ where: { tenantId: ctx.tenantId, id: input.branchId! } });
    if (!b) throw new DomainError("NOT_FOUND");
    requirePermission(ctx, "schedule.assign", branchTarget(b));
    return employeesPlacedIn(tx, ctx, { branchId: b.id });
  }
  const d = await tx.department.findFirst({ where: { tenantId: ctx.tenantId, id: input.departmentId! } });
  if (!d) throw new DomainError("NOT_FOUND");
  requirePermission(ctx, "schedule.assign", await departmentTarget(tx, ctx.tenantId, d));
  return employeesPlacedIn(tx, ctx, { departmentIds: await departmentSubtree(tx, ctx.tenantId, [d.id]) });
}

type AssignmentFields = Omit<
  Prisma.ScheduleAssignmentUncheckedCreateInput,
  "tenantId" | "employeeId" | "effectiveFrom" | "effectiveTo"
>;

/**
 * Makes room for [from, to) on the layer: assignments around it are trimmed or split (keeping
 * their rotation anchor, so a cycle carries on), and ones inside it are removed.
 */
async function clearRange(
  tx: Tx,
  ctx: TenantContext,
  employeeId: string,
  layer: "base" | "seasonal",
  from: string,
  to: string | null,
): Promise<string[]> {
  const end = to ?? FAR;
  const overlapping = await tx.scheduleAssignment.findMany({
    where: {
      tenantId: ctx.tenantId,
      employeeId,
      layer,
      effectiveFrom: { lt: day(end) },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: day(from) } }],
    },
  });
  const touched: string[] = [];
  for (const a of overlapping) {
    const aFrom = iso(a.effectiveFrom);
    const aEnd = a.effectiveTo ? iso(a.effectiveTo) : FAR;
    touched.push(a.id);
    const tailFrom = aEnd > end ? end : null;
    if (aFrom < from) {
      await tx.scheduleAssignment.update({
        where: { id: a.id },
        data: { effectiveTo: day(from), updatedBy: ctx.userId },
      });
    } else if (tailFrom) {
      await tx.scheduleAssignment.update({
        where: { id: a.id },
        data: { effectiveFrom: day(tailFrom), updatedBy: ctx.userId },
      });
      continue;
    } else {
      await tx.scheduleAssignment.delete({ where: { id: a.id } });
    }
    if (tailFrom) {
      const { id: _id, createdAt: _c, updatedAt: _u, effectiveFrom: _f, ...rest } = a;
      await tx.scheduleAssignment.create({
        data: {
          ...rest,
          weeklyTemplate: (a.weeklyTemplate ?? Prisma.DbNull) as Prisma.InputJsonValue,
          effectiveFrom: day(tailFrom),
          createdBy: ctx.userId,
          updatedBy: ctx.userId,
        },
      });
    }
  }
  return touched;
}

/** Tells the employee their schedule changed, when the change reaches today or later. */
async function tellEmployee(tx: Tx, ctx: TenantContext, employeeId: string, from: string, to: string | null) {
  const today = todayOf(ctx);
  if (to !== null && to <= today) return;
  const member = await tx.tenantMembership.findFirst({
    where: { tenantId: ctx.tenantId, employeeId, status: "active", isSupportGrant: false },
    select: { id: true },
  });
  if (!member || member.id === ctx.membershipId) return;
  await notify(tx, ctx.tenantId, {
    recipientMembershipId: member.id,
    category: "attendance",
    eventCode: "attendance.scheduleChanged",
    params: { from: from < today ? today : from },
    entityType: "employee",
    entityId: employeeId,
    linkPath: "/me/schedule",
  });
}

/**
 * Assigns a schedule to employees, a branch or a department (MODULES H "bulk assignment").
 * Each employee must work in the schedule's company on its first day.
 */
export async function assignSchedule(
  db: DbClient,
  ctx: TenantContext,
  input: ScheduleAssignInput,
): Promise<AssignResult> {
  requirePermission(ctx, "schedule.assign");
  const to = input.lastDay ? addDays(input.lastDay, 1) : null;
  const affected = await inTenant(db, ctx, async (tx) => {
    const ids = await targetEmployees(tx, ctx, input);
    if (ids.length === 0) throw new DomainError("BUSINESS_RULE", "errors.attendance.nobodyToAssign");
    if (ids.length > SCHEDULE_ASSIGN_MAX)
      throw new DomainError("BUSINESS_RULE", "errors.attendance.tooManyToAssign", { max: SCHEDULE_ASSIGN_MAX });
    if (input.kind === "rotation") {
      const r = await tx.rotationPattern.findFirst({
        where: { tenantId: ctx.tenantId, companyId: input.companyId, id: input.rotationId!, active: true },
      });
      if (!r)
        throw new DomainError("VALIDATION", undefined, undefined, { rotationId: ["errors.shifts.unknownRotation"] });
    }
    await assertShiftsOfCompany(tx, ctx.tenantId, input.companyId, input.shiftId ? [input.shiftId] : [], "shiftId");
    await assertShiftsOfCompany(tx, ctx.tenantId, input.companyId, input.weekly ?? [], "weekly");

    const places = await positionsOf(tx, ctx.tenantId, ids, input.effectiveFrom);
    const fields: AssignmentFields = {
      companyId: input.companyId,
      layer: input.layer,
      kind: input.kind,
      shiftId: input.shiftId,
      weeklyTemplate: input.weekly ? (input.weekly as Prisma.InputJsonValue) : Prisma.DbNull,
      rotationId: input.rotationId,
      rotationAnchorDate: input.rotationAnchorDate ? day(input.rotationAnchorDate) : null,
      label: input.label,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    };
    for (const employeeId of ids) {
      const { employee } = await managedEmployee(tx, ctx, employeeId, "schedule.assign");
      if (places.get(employeeId)?.companyId !== input.companyId)
        throw new DomainError("BUSINESS_RULE", "errors.attendance.otherCompany", {
          employeeNumber: employee.employeeNumber,
        });
      const replaced = await clearRange(tx, ctx, employeeId, input.layer, input.effectiveFrom, to);
      const a = await tx.scheduleAssignment.create({
        data: {
          tenantId: ctx.tenantId,
          employeeId,
          effectiveFrom: day(input.effectiveFrom),
          effectiveTo: to ? day(to) : null,
          ...fields,
        },
        select: { id: true },
      });
      await audit(tx, ctx, {
        action: "schedule.assign",
        entityType: "employee",
        entityId: employeeId,
        changes: {
          assignmentId: a.id,
          layer: input.layer,
          kind: input.kind,
          effectiveFrom: input.effectiveFrom,
          lastDay: input.lastDay,
          shiftId: input.shiftId,
          rotationId: input.rotationId,
          ...(replaced.length > 0 ? { replaced: replaced.join(",") } : {}),
        },
      });
      await tellEmployee(tx, ctx, employeeId, input.effectiveFrom, to);
    }
    return ids;
  });
  const until = input.lastDay ?? addDays(todayOf(ctx), 1);
  await recalculateEach(
    db,
    ctx,
    affected.map((employeeId) => ({ employeeId, from: input.effectiveFrom, to: until })),
  );
  return { employees: affected.length };
}

async function assignmentForManage(tx: Tx, ctx: TenantContext, assignmentId: string) {
  requirePermission(ctx, "schedule.assign");
  const a = await tx.scheduleAssignment.findFirst({ where: { tenantId: ctx.tenantId, id: assignmentId } });
  if (!a) throw new DomainError("NOT_FOUND");
  await managedEmployee(tx, ctx, a.employeeId, "schedule.assign");
  return a;
}

/** Ends an assignment after `lastDay` (its days after that have no schedule from it). */
export async function endAssignment(
  db: DbClient,
  ctx: TenantContext,
  input: { assignmentId: string; lastDay: string },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const a = await assignmentForManage(tx, ctx, input.assignmentId);
    const to = addDays(input.lastDay, 1);
    const from = iso(a.effectiveFrom);
    const oldTo = a.effectiveTo ? iso(a.effectiveTo) : null;
    if (input.lastDay < from || (oldTo !== null && to >= oldTo))
      throw new DomainError("VALIDATION", undefined, undefined, { lastDay: ["errors.validation.dateOrder"] });
    await tx.scheduleAssignment.update({ where: { id: a.id }, data: { effectiveTo: day(to), updatedBy: ctx.userId } });
    await audit(tx, ctx, {
      action: "schedule.end",
      entityType: "employee",
      entityId: a.employeeId,
      changes: { assignmentId: a.id, effectiveTo: [oldTo, to] },
    });
    await tellEmployee(tx, ctx, a.employeeId, to, oldTo);
    await recalculate(tx, ctx, a.employeeId, to, oldTo ? addDays(oldTo, -1) : addDays(todayOf(ctx), 1));
  });
}

/** Withdraws an assignment that hasn't started. */
export async function withdrawAssignment(db: DbClient, ctx: TenantContext, assignmentId: string): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const a = await assignmentForManage(tx, ctx, assignmentId);
    const from = iso(a.effectiveFrom);
    if (from <= todayOf(ctx)) throw new DomainError("BUSINESS_RULE", "errors.attendance.assignmentStarted");
    await tx.scheduleAssignment.delete({ where: { id: a.id } });
    await audit(tx, ctx, {
      action: "schedule.withdraw",
      entityType: "employee",
      entityId: a.employeeId,
      changes: { assignmentId: a.id, layer: a.layer, effectiveFrom: from },
    });
    await tellEmployee(tx, ctx, a.employeeId, from, a.effectiveTo ? iso(a.effectiveTo) : null);
    await recalculate(tx, ctx, a.employeeId, from, addDays(todayOf(ctx), 1));
  });
}

// --- Overrides --------------------------------------------------------------------------------

/** Sets one date by hand: a shift of the employee's company, or a rest day. */
export async function setOverride(db: DbClient, ctx: TenantContext, input: ScheduleOverrideInput): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    await managedEmployee(tx, ctx, input.employeeId, "schedule.assign");
    const place = (await positionsOf(tx, ctx.tenantId, [input.employeeId], input.date)).get(input.employeeId);
    if (!place) throw new DomainError("BUSINESS_RULE", "errors.attendance.notEmployed");
    if (input.shiftId) await assertShiftsOfCompany(tx, ctx.tenantId, place.companyId, [input.shiftId], "shiftId");
    const existing = await tx.scheduleOverride.findFirst({
      where: { tenantId: ctx.tenantId, employeeId: input.employeeId, date: day(input.date) },
    });
    const data = { companyId: place.companyId, shiftId: input.shiftId, reason: input.reason, updatedBy: ctx.userId };
    if (existing) await tx.scheduleOverride.update({ where: { id: existing.id }, data });
    else
      await tx.scheduleOverride.create({
        data: {
          tenantId: ctx.tenantId,
          employeeId: input.employeeId,
          date: day(input.date),
          ...data,
          createdBy: ctx.userId,
        },
      });
    await audit(tx, ctx, {
      action: "schedule.override",
      entityType: "employee",
      entityId: input.employeeId,
      changes: { date: input.date, shiftId: [existing?.shiftId ?? null, input.shiftId], reason: input.reason },
    });
    await tellEmployee(tx, ctx, input.employeeId, input.date, addDays(input.date, 1));
    await recalculate(tx, ctx, input.employeeId, input.date, input.date);
  });
}

export async function deleteOverride(db: DbClient, ctx: TenantContext, overrideId: string): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    requirePermission(ctx, "schedule.assign");
    const o = await tx.scheduleOverride.findFirst({ where: { tenantId: ctx.tenantId, id: overrideId } });
    if (!o) throw new DomainError("NOT_FOUND");
    await managedEmployee(tx, ctx, o.employeeId, "schedule.assign");
    await tx.scheduleOverride.delete({ where: { id: o.id } });
    const date = iso(o.date);
    await audit(tx, ctx, {
      action: "schedule.override_delete",
      entityType: "employee",
      entityId: o.employeeId,
      changes: { date, shiftId: o.shiftId },
    });
    await tellEmployee(tx, ctx, o.employeeId, date, addDays(date, 1));
    await recalculate(tx, ctx, o.employeeId, date, date);
  });
}

// --- Extra punch branches (MODULES G: "employees can be allowed several branches") ------------

export async function addAttendanceBranch(
  db: DbClient,
  ctx: TenantContext,
  input: { employeeId: string; branchId: string },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    await managedEmployee(tx, ctx, input.employeeId, "schedule.assign");
    const b = await tx.branch.findFirst({ where: { tenantId: ctx.tenantId, id: input.branchId, active: true } });
    if (!b) throw new DomainError("NOT_FOUND");
    try {
      await tx.attendanceBranch.create({
        data: { tenantId: ctx.tenantId, employeeId: input.employeeId, branchId: b.id, createdBy: ctx.userId },
      });
    } catch (error) {
      if (isUniqueViolation(error)) return;
      throw error;
    }
    await audit(tx, ctx, {
      action: "attendance_branch.add",
      entityType: "employee",
      entityId: input.employeeId,
      changes: { branchId: b.id },
    });
  });
}

export async function removeAttendanceBranch(
  db: DbClient,
  ctx: TenantContext,
  attendanceBranchId: string,
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    requirePermission(ctx, "schedule.assign");
    const row = await tx.attendanceBranch.findFirst({ where: { tenantId: ctx.tenantId, id: attendanceBranchId } });
    if (!row) throw new DomainError("NOT_FOUND");
    await managedEmployee(tx, ctx, row.employeeId, "schedule.assign");
    await tx.attendanceBranch.delete({ where: { id: row.id } });
    await audit(tx, ctx, {
      action: "attendance_branch.remove",
      entityType: "employee",
      entityId: row.employeeId,
      changes: { branchId: row.branchId },
    });
  });
}

// --- Views ------------------------------------------------------------------------------------

export type ScheduleCell = {
  date: string;
  kind: "shift" | "rest" | "holiday" | "unscheduled" | "not_employed";
  shiftId: string | null;
  override: boolean;
  seasonal: boolean;
};

export type ShiftLegend = { id: string; code: string; nameAr: string; nameEn: string; times: string };

export type ScheduleRow = {
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  cells: ScheduleCell[];
};

function cellOf(p: DayPlan): ScheduleCell {
  if (!p.employed) return { date: p.date, kind: "not_employed", shiftId: null, override: false, seasonal: false };
  const s = p.scheduled;
  const source = "source" in s ? s.source : null;
  return {
    date: p.date,
    kind: s.kind === "shift" ? (p.shiftVersionId ? "shift" : "unscheduled") : s.kind,
    shiftId: p.shiftId,
    override: source === "override",
    seasonal: source === "seasonal",
  };
}

async function legendOf(tx: Tx, tenantId: string, rows: readonly ScheduleRow[], on: string): Promise<ShiftLegend[]> {
  const ids = [...new Set(rows.flatMap((r) => r.cells.map((c) => c.shiftId)).filter((id): id is string => !!id))];
  if (ids.length === 0) return [];
  const shifts = await tx.shift.findMany({
    where: { tenantId, id: { in: ids } },
    include: { versions: { orderBy: { effectiveFrom: "desc" } } },
    orderBy: { code: "asc" },
  });
  return shifts.map((s) => {
    const v = s.versions.find((x) => iso(x.effectiveFrom) <= on) ?? s.versions.at(-1);
    const segments = (v?.segments ?? []) as { start: string; end: string }[];
    return {
      id: s.id,
      code: s.code,
      nameAr: s.nameAr,
      nameEn: s.nameEn,
      times: segments.map((g) => `${g.start}–${g.end}`).join(" · "),
    };
  });
}

const NAME = Prisma.sql`
  concat_ws(' ', e.first_name_ar, e.father_name_ar, e.grandfather_name_ar, e.family_name_ar) AS "nameAr",
  concat_ws(' ', e.first_name_en, e.father_name_en, e.grandfather_name_en, e.family_name_en) AS "nameEn"`;

export const SCHEDULE_PAGE = 50;

/**
 * The schedule grid (MODULES H "weekly and monthly views"): employees the member may see,
 * by company, branch or department, one cell per date.
 */
export async function scheduleGrid(
  db: DbClient,
  ctx: TenantContext,
  opts: { from: string; to: string; companyId?: string; branchId?: string; departmentId?: string; page: number },
): Promise<{ rows: ScheduleRow[]; legend: ShiftLegend[]; hasMore: boolean }> {
  if (!allows(ctx, "schedule.view") && !allows(ctx, "team.schedule.view")) requirePermission(ctx, "schedule.view");
  return inTenant(db, ctx, async (tx) => {
    const filter = await listFilter(tx, ctx, ["schedule.view"], "team.schedule.view");
    if (!filter) return { rows: [], legend: [], hasMore: false };
    const depts = opts.departmentId ? await departmentSubtree(tx, ctx.tenantId, [opts.departmentId]) : null;
    const people = await tx.$queryRaw<{ id: string; employeeNumber: string; nameAr: string; nameEn: string }[]>`
      WITH p AS (${positionsSql(ctx.tenantId, opts.from)})
      SELECT e.id::text AS id, e.employee_number AS "employeeNumber", ${NAME}
        FROM employee e JOIN p ON p.employee_id = e.id
       WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.deleted_at IS NULL AND e.status <> 'exited'
         AND ${filter.sql}
         ${opts.companyId ? Prisma.sql`AND p.company_id = ${opts.companyId}::uuid` : Prisma.empty}
         ${opts.branchId ? Prisma.sql`AND p.branch_id = ${opts.branchId}::uuid` : Prisma.empty}
         ${depts ? Prisma.sql`AND p.department_id = ANY(${depts}::uuid[])` : Prisma.empty}
       ORDER BY e.employee_number
       LIMIT ${SCHEDULE_PAGE + 1} OFFSET ${(opts.page - 1) * SCHEDULE_PAGE}`;
    const page = people.slice(0, SCHEDULE_PAGE);
    const plans = await planDaysFor(
      tx,
      ctx.tenantId,
      page.map((p) => p.id),
      opts.from,
      opts.to,
    );
    const rows = page.map((p) => ({
      employeeId: p.id,
      employeeNumber: p.employeeNumber,
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      cells: (plans.get(p.id) ?? []).map(cellOf),
    }));
    return { rows, legend: await legendOf(tx, ctx.tenantId, rows, opts.from), hasMore: people.length > SCHEDULE_PAGE };
  });
}

export type AssignmentView = {
  id: string;
  layer: "base" | "seasonal";
  kind: "fixed_shift" | "weekly" | "rotation";
  effectiveFrom: string;
  /** Inclusive. */
  lastDay: string | null;
  label: string | null;
  shiftCode: string | null;
  rotationCode: string | null;
  weekly: (string | null)[] | null;
  /** The weekly pattern's shift codes, Sunday first (null: rest). */
  weeklyCodes: (string | null)[] | null;
  rotationAnchorDate: string | null;
  started: boolean;
};

export type EmployeeSchedule = {
  canManage: boolean;
  companyId: string | null;
  assignments: AssignmentView[];
  overrides: { id: string; date: string; shiftId: string | null; shiftCode: string | null; reason: string }[];
  branches: { id: string; branchId: string; code: string; nameAr: string; nameEn: string }[];
  rows: ScheduleRow[];
  legend: ShiftLegend[];
};

/** One employee's schedule: assignments, overrides, extra branches and the coming weeks. */
export async function employeeSchedule(
  db: DbClient,
  ctx: TenantContext,
  employeeId: string,
  range: { from: string; to: string },
): Promise<EmployeeSchedule> {
  return inTenant(db, ctx, async (tx) => {
    const { target, position } = await readableEmployee(tx, ctx, employeeId, "schedule");
    return scheduleOfEmployee(tx, ctx, employeeId, range, {
      canManage: may(ctx, "schedule.assign", target),
      companyId: position?.companyId ?? null,
    });
  });
}

/** The member's own schedule (self.attendance.view). */
export async function mySchedule(
  db: DbClient,
  ctx: TenantContext,
  range: { from: string; to: string },
): Promise<EmployeeSchedule> {
  const employeeId = selfEmployeeId(ctx, "self.attendance.view");
  return inTenant(db, ctx, (tx) =>
    scheduleOfEmployee(tx, ctx, employeeId, range, { canManage: false, companyId: null }),
  );
}

async function scheduleOfEmployee(
  tx: Tx,
  ctx: TenantContext,
  employeeId: string,
  range: { from: string; to: string },
  extra: { canManage: boolean; companyId: string | null },
): Promise<EmployeeSchedule> {
  const today = todayOf(ctx);
  const [assignments, overrides, branches, employee, plans] = await Promise.all([
    tx.scheduleAssignment.findMany({
      where: { tenantId: ctx.tenantId, employeeId },
      include: { shift: { select: { code: true } }, rotation: { select: { code: true } } },
      orderBy: [{ effectiveFrom: "desc" }],
    }),
    tx.scheduleOverride.findMany({
      where: { tenantId: ctx.tenantId, employeeId, date: { gte: day(addDays(today, -31)) } },
      include: { shift: { select: { code: true } } },
      orderBy: { date: "asc" },
    }),
    tx.attendanceBranch.findMany({
      where: { tenantId: ctx.tenantId, employeeId },
      include: { branch: { select: { code: true, nameAr: true, nameEn: true } } },
    }),
    tx.employee.findFirstOrThrow({ where: { tenantId: ctx.tenantId, id: employeeId } }),
    planDaysFor(tx, ctx.tenantId, [employeeId], range.from, range.to),
  ]);
  const weeklyIds = [
    ...new Set(assignments.flatMap((a) => ((a.weeklyTemplate ?? []) as (string | null)[]).filter((x) => x !== null))),
  ];
  const codeOf = new Map(
    weeklyIds.length === 0
      ? []
      : (
          await tx.shift.findMany({
            where: { tenantId: ctx.tenantId, id: { in: weeklyIds } },
            select: { id: true, code: true },
          })
        ).map((x) => [x.id, x.code]),
  );
  const rows: ScheduleRow[] = [
    {
      employeeId,
      employeeNumber: employee.employeeNumber,
      nameAr: fullNameAr(employee),
      nameEn: fullNameEn(employee),
      cells: (plans.get(employeeId) ?? []).map(cellOf),
    },
  ];
  return {
    ...extra,
    assignments: assignments.map((a) => ({
      id: a.id,
      layer: a.layer,
      kind: a.kind,
      effectiveFrom: iso(a.effectiveFrom),
      lastDay: a.effectiveTo ? addDays(iso(a.effectiveTo), -1) : null,
      label: a.label,
      shiftCode: a.shift?.code ?? null,
      rotationCode: a.rotation?.code ?? null,
      weekly: a.weeklyTemplate ? (a.weeklyTemplate as (string | null)[]) : null,
      weeklyCodes: a.weeklyTemplate
        ? (a.weeklyTemplate as (string | null)[]).map((id) => (id ? (codeOf.get(id) ?? "?") : null))
        : null,
      rotationAnchorDate: a.rotationAnchorDate ? iso(a.rotationAnchorDate) : null,
      started: iso(a.effectiveFrom) <= today,
    })),
    overrides: overrides.map((o) => ({
      id: o.id,
      date: iso(o.date),
      shiftId: o.shiftId,
      shiftCode: o.shift?.code ?? null,
      reason: o.reason,
    })),
    branches: branches.map((b) => ({ id: b.id, branchId: b.branchId, ...b.branch })),
    rows,
    legend: await legendOf(tx, ctx.tenantId, rows, range.from),
  };
}
