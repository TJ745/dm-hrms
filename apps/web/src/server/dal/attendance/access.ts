import "server-only";
import { recalculateDays } from "@dmhr/attendance";
import { addDays } from "@dmhr/business-logic";
import type { DbClient, Tx } from "@dmhr/database";
import type { PermissionCode, Target } from "@dmhr/permissions";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { type EmployeeTarget, employeeTarget, findEmployee, may, todayOf } from "../employees/access";

/**
 * Who sees and changes whose attendance and schedule (PERMISSIONS §4.3, §6):
 * - the attendance and schedule permissions at the employee's position (HR, scoped);
 * - the reporting line (`team.*`), read only;
 * - the employee themself (`self.*`).
 * Outside all of them the employee answers NOT_FOUND, as everywhere else.
 */

export type AttendanceArea = "attendance" | "schedule" | "overtime";

const READ: Record<AttendanceArea, { scoped: PermissionCode; team: PermissionCode | null; self: PermissionCode }> = {
  attendance: { scoped: "attendance.view", team: "team.attendance.view", self: "self.attendance.view" },
  schedule: { scoped: "schedule.view", team: "team.schedule.view", self: "self.attendance.view" },
  overtime: { scoped: "overtime.view", team: "team.attendance.view", self: "self.attendance.view" },
};

export type AttendanceReader = "scoped" | "team" | "self";

/** How the member may read an employee's attendance, schedule or overtime; null: not at all. */
export function readerOf(ctx: TenantContext, area: AttendanceArea, target: Target): AttendanceReader | null {
  const r = READ[area];
  if (may(ctx, r.scoped, target)) return "scoped";
  if (r.team && may(ctx, r.team, target)) return "team";
  if (ctx.employeeId !== null && target.employeeId === ctx.employeeId && allows(ctx, r.self)) return "self";
  return null;
}

/** Loads the employee and checks the member may read their `area`; NOT_FOUND otherwise. */
export async function readableEmployee(
  tx: Tx,
  ctx: TenantContext,
  employeeId: string,
  area: AttendanceArea,
): Promise<EmployeeTarget & { reader: AttendanceReader }> {
  const r = READ[area];
  const codes = [r.scoped, ...(r.team ? [r.team] : []), r.self];
  if (!codes.some((c) => allows(ctx, c))) requirePermission(ctx, r.scoped);
  await findEmployee(tx, ctx.tenantId, employeeId);
  const t = await employeeTarget(tx, ctx, employeeId);
  const reader = readerOf(ctx, area, t.target);
  if (!reader) throw new DomainError("NOT_FOUND");
  return { ...t, reader };
}

/** Loads the employee and checks `code` at their position (HR actions on someone's attendance). */
export async function managedEmployee(tx: Tx, ctx: TenantContext, employeeId: string, code: PermissionCode) {
  requirePermission(ctx, code);
  const employee = await findEmployee(tx, ctx.tenantId, employeeId, true);
  const t = await employeeTarget(tx, ctx, employeeId);
  requirePermission(ctx, code, t.target);
  return { employee, ...t };
}

/** The member's own employee record, for self-service pages and punches. */
export function selfEmployeeId(ctx: TenantContext, code: PermissionCode): string {
  requirePermission(ctx, code);
  if (!ctx.employeeId) throw new DomainError("BUSINESS_RULE", "errors.attendance.noEmployee");
  return ctx.employeeId;
}

/**
 * Recalculates the days of one employee after a change (CALCULATIONS §4.1). Days in the future
 * have nothing to calculate beyond tomorrow, so the range stops there.
 */
export async function recalculate(tx: Tx, ctx: TenantContext, employeeId: string, from: string, to: string) {
  const limit = addDays(todayOf(ctx), 1);
  const end = to < limit ? to : limit;
  if (from > end) return [];
  return recalculateDays(tx, { tenantId: ctx.tenantId, employeeId, from, to: end, now: ctx.now() });
}

/**
 * How far back a schedule change recalculates days by itself. Older days keep their results
 * until someone with `attendance.recalculate` re-runs them for a range.
 */
export const RECALC_WINDOW_DAYS = 31;

/**
 * After a change to many employees' schedules has committed: each employee's affected days are
 * recalculated in a transaction of their own, so one long batch can't hit the transaction limit.
 */
export async function recalculateEach(
  db: DbClient,
  ctx: TenantContext,
  items: readonly { employeeId: string; from: string; to: string }[],
): Promise<void> {
  const earliest = addDays(todayOf(ctx), -RECALC_WINDOW_DAYS);
  for (const item of items) {
    const from = item.from < earliest ? earliest : item.from;
    await inTenant(db, ctx, (tx) => recalculate(tx, ctx, item.employeeId, from, item.to));
  }
}

/** A change to a payroll-locked day is refused (MODULES G business rules). */
export async function assertNotLocked(tx: Tx, tenantId: string, employeeId: string, from: string, to: string) {
  const locked = await tx.attendanceDay.count({
    where: {
      tenantId,
      employeeId,
      payrollLocked: true,
      workDate: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) },
    },
  });
  if (locked > 0) throw new DomainError("BUSINESS_RULE", "errors.attendance.dayLocked");
}
