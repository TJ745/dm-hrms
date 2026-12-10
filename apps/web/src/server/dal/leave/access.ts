import "server-only";
import type { Tx } from "@dmhr/database";
import type { PermissionCode, Target } from "@dmhr/permissions";
import { type TenantContext, allows, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { type EmployeeTarget, employeeTarget, findEmployee, may } from "../employees/access";

/**
 * Who sees and changes whose leave (PERMISSIONS §4.3, §6):
 * - `leave.view` at the employee's position (HR, scoped), read;
 * - the reporting line (`team.leave.view`), read;
 * - the employee themself (`self.leave.view`, `self.leave.request`);
 * - `leave.request.onbehalf` at the employee's position: request for them, and change leave that
 *   has started (D53);
 * - `leave.balance.adjust` at the employee's position: adjustments and opening balances.
 * Outside all of them the employee answers NOT_FOUND, as everywhere else.
 */

export type LeaveReader = "scoped" | "team" | "self";

export function leaveReaderOf(ctx: TenantContext, target: Target): LeaveReader | null {
  if (may(ctx, "leave.view", target)) return "scoped";
  if (may(ctx, "team.leave.view", target)) return "team";
  if (ctx.employeeId !== null && target.employeeId === ctx.employeeId && allows(ctx, "self.leave.view")) return "self";
  return null;
}

/** Loads the employee and checks the member may read their leave; NOT_FOUND otherwise. */
export async function leaveReadable(
  tx: Tx,
  ctx: TenantContext,
  employeeId: string,
): Promise<EmployeeTarget & { reader: LeaveReader }> {
  const codes: PermissionCode[] = ["leave.view", "team.leave.view", "self.leave.view"];
  if (!codes.some((c) => allows(ctx, c))) requirePermission(ctx, "leave.view");
  await findEmployee(tx, ctx.tenantId, employeeId);
  const t = await employeeTarget(tx, ctx, employeeId);
  const reader = leaveReaderOf(ctx, t.target);
  if (!reader) throw new DomainError("NOT_FOUND");
  return { ...t, reader };
}

/** Loads the employee and checks `code` at their position (HR actions on someone's leave). */
export async function leaveManaged(tx: Tx, ctx: TenantContext, employeeId: string, code: PermissionCode) {
  requirePermission(ctx, code);
  const employee = await findEmployee(tx, ctx.tenantId, employeeId);
  const t = await employeeTarget(tx, ctx, employeeId);
  requirePermission(ctx, code, t.target);
  return { employee, ...t };
}

/** The member's own employee record, for self-service. */
export function selfLeaveEmployee(ctx: TenantContext, code: PermissionCode): string {
  requirePermission(ctx, code);
  if (!ctx.employeeId) throw new DomainError("BUSINESS_RULE", "errors.attendance.noEmployee");
  return ctx.employeeId;
}

/**
 * Who a request is for: oneself (`self.leave.request`), or an employee in reach of
 * `leave.request.onbehalf`.
 */
export async function requestActor(
  tx: Tx,
  ctx: TenantContext,
  employeeId: string | undefined,
): Promise<{ employeeId: string; onBehalf: boolean }> {
  if (!employeeId || employeeId === ctx.employeeId) {
    return { employeeId: selfLeaveEmployee(ctx, "self.leave.request"), onBehalf: false };
  }
  await leaveManaged(tx, ctx, employeeId, "leave.request.onbehalf");
  return { employeeId, onBehalf: true };
}
