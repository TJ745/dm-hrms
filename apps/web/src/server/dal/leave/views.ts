import "server-only";
import { loadLeaveEmployee, positionOn } from "@dmhr/attendance";
import { addDays, monthEnd } from "@dmhr/business-logic";
import { type DbClient, Prisma } from "@dmhr/database";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { iso, listFilter, may, positionsSql, todayOf } from "../employees/access";
import { leaveReadable, selfLeaveEmployee } from "./access";
import { eligibilityOf } from "./types";

/**
 * Leave lists, history and the leave calendar (MODULES I). Lists show employees in reach of
 * `leave.view` and the member's reporting line (`team.leave.view`); the calendar uses
 * `leave.calendar.view` the same way.
 */

export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled";

export type LeaveRequestRow = {
  id: string;
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  leaveTypeId: string;
  typeCode: string;
  typeNameAr: string;
  typeNameEn: string;
  unit: "day" | "half_day" | "hour";
  startDate: string;
  endDate: string;
  startHalf: boolean;
  endHalf: boolean;
  amount: number;
  status: LeaveStatus;
  instanceId: string | null;
  cancellationPending: boolean;
  createdAt: Date;
};

const NAME = Prisma.sql`
  concat_ws(' ', e.first_name_ar, e.father_name_ar, e.grandfather_name_ar, e.family_name_ar) AS "nameAr",
  concat_ws(' ', e.first_name_en, e.father_name_en, e.grandfather_name_en, e.family_name_en) AS "nameEn"`;

const ROW = Prisma.sql`
  r.id::text AS id, e.id::text AS "employeeId", e.employee_number AS "employeeNumber", ${NAME},
  t.id::text AS "leaveTypeId", t.code AS "typeCode", t.name_ar AS "typeNameAr", t.name_en AS "typeNameEn",
  t.unit::text AS unit, to_char(r.start_date, 'YYYY-MM-DD') AS "startDate", to_char(r.end_date, 'YYYY-MM-DD') AS "endDate",
  r.start_half AS "startHalf", r.end_half AS "endHalf", r.amount::float8 AS amount, r.status::text AS status,
  r.workflow_instance_id::text AS "instanceId",
  EXISTS (SELECT 1 FROM leave_cancellation c WHERE c.tenant_id = r.tenant_id AND c.request_id = r.id AND c.status = 'pending')
    AS "cancellationPending",
  r.created_at AS "createdAt"`;

export const LEAVE_PAGE_SIZE = 50;

export async function listLeaveRequests(
  db: DbClient,
  ctx: TenantContext,
  q: {
    status?: LeaveStatus | null;
    leaveTypeId?: string | null;
    companyId?: string | null;
    branchId?: string | null;
    departmentId?: string | null;
    from?: string | null;
    to?: string | null;
    page?: number;
  },
): Promise<{ rows: LeaveRequestRow[]; total: number }> {
  if (!allows(ctx, "leave.view") && !allows(ctx, "team.leave.view")) requirePermission(ctx, "leave.view");
  return inTenant(db, ctx, async (tx) => {
    const filter = await listFilter(tx, ctx, ["leave.view"], "team.leave.view");
    if (!filter) return { rows: [], total: 0 };
    const where = Prisma.sql`r.tenant_id = ${ctx.tenantId}::uuid AND ${filter.sql}
      ${q.status ? Prisma.sql`AND r.status = ${q.status}::leave_request_status` : Prisma.empty}
      ${q.leaveTypeId ? Prisma.sql`AND r.leave_type_id = ${q.leaveTypeId}::uuid` : Prisma.empty}
      ${q.companyId ? Prisma.sql`AND p.company_id = ${q.companyId}::uuid` : Prisma.empty}
      ${q.branchId ? Prisma.sql`AND p.branch_id = ${q.branchId}::uuid` : Prisma.empty}
      ${q.departmentId ? Prisma.sql`AND p.department_id = ${q.departmentId}::uuid` : Prisma.empty}
      ${q.from ? Prisma.sql`AND r.end_date >= ${q.from}::date` : Prisma.empty}
      ${q.to ? Prisma.sql`AND r.start_date <= ${q.to}::date` : Prisma.empty}`;
    const from = Prisma.sql`
      FROM leave_request r
      JOIN employee e ON e.tenant_id = r.tenant_id AND e.id = r.employee_id
      JOIN leave_type t ON t.tenant_id = r.tenant_id AND t.id = r.leave_type_id
      JOIN p ON p.employee_id = e.id`;
    const page = Math.max(1, q.page ?? 1);
    const [rows, count] = await Promise.all([
      tx.$queryRaw<LeaveRequestRow[]>`
        WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))})
        SELECT ${ROW} ${from} WHERE ${where}
        ORDER BY (r.status = 'pending') DESC, r.start_date DESC, e.employee_number
        LIMIT ${LEAVE_PAGE_SIZE} OFFSET ${(page - 1) * LEAVE_PAGE_SIZE}`,
      tx.$queryRaw<{ n: number }[]>`
        WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))})
        SELECT count(*)::int AS n ${from} WHERE ${where}`,
    ]);
    return { rows, total: count[0]?.n ?? 0 };
  });
}

/** One employee's requests (their page), or the member's own when `employeeId` is null. */
export async function employeeLeaveRequests(
  db: DbClient,
  ctx: TenantContext,
  employeeId: string | null,
): Promise<LeaveRequestRow[]> {
  return inTenant(db, ctx, async (tx) => {
    const id = employeeId ?? selfLeaveEmployee(ctx, "self.leave.view");
    if (employeeId) await leaveReadable(tx, ctx, employeeId);
    return tx.$queryRaw<LeaveRequestRow[]>`
      SELECT ${ROW}
        FROM leave_request r
        JOIN employee e ON e.tenant_id = r.tenant_id AND e.id = r.employee_id
        JOIN leave_type t ON t.tenant_id = r.tenant_id AND t.id = r.leave_type_id
       WHERE r.tenant_id = ${ctx.tenantId}::uuid AND r.employee_id = ${id}::uuid
       ORDER BY r.start_date DESC
       LIMIT 200`;
  });
}

export type LeaveRequestDetail = LeaveRequestRow & {
  reason: string | null;
  contact: string | null;
  delegate: string | null;
  attachmentName: string | null;
  originalEndDate: string | null;
  changeReason: string | null;
  days: { date: string; amount: number; payPercent: number | null }[];
  cancellations: { id: string; reason: string; status: string; instanceId: string | null; createdAt: Date }[];
  /** What the member can do with it now. */
  can: { withdraw: boolean; requestCancellation: boolean; change: boolean };
};

export async function getLeaveRequest(
  db: DbClient,
  ctx: TenantContext,
  requestId: string,
): Promise<LeaveRequestDetail> {
  return inTenant(db, ctx, async (tx) => {
    const r = await tx.leaveRequest.findFirst({
      where: { tenantId: ctx.tenantId, id: requestId },
      include: {
        delegate: {
          select: {
            employeeNumber: true,
            firstNameAr: true,
            familyNameAr: true,
            firstNameEn: true,
            familyNameEn: true,
          },
        },
        attachment: { select: { originalName: true } },
        days: { orderBy: { date: "asc" } },
        cancellations: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!r) throw new DomainError("NOT_FOUND");
    const { target } = await leaveReadable(tx, ctx, r.employeeId);
    const [row] = await tx.$queryRaw<LeaveRequestRow[]>`
      SELECT ${ROW}
        FROM leave_request r
        JOIN employee e ON e.tenant_id = r.tenant_id AND e.id = r.employee_id
        JOIN leave_type t ON t.tenant_id = r.tenant_id AND t.id = r.leave_type_id
       WHERE r.tenant_id = ${ctx.tenantId}::uuid AND r.id = ${r.id}::uuid`;
    const today = todayOf(ctx);
    const own = r.employeeId === ctx.employeeId;
    const onBehalf = may(ctx, "leave.request.onbehalf", target);
    const started = iso(r.startDate) <= today;
    const d = r.delegate;
    return {
      ...row!,
      reason: r.reason,
      contact: r.contact,
      delegate: d
        ? `${d.employeeNumber} · ${d.firstNameEn} ${d.familyNameEn} · ${d.firstNameAr} ${d.familyNameAr}`
        : null,
      attachmentName: r.attachment?.originalName ?? null,
      originalEndDate: r.originalEndDate ? iso(r.originalEndDate) : null,
      changeReason: r.changeReason,
      days: r.days.map((x) => ({
        date: iso(x.date),
        amount: Number(x.amount),
        payPercent: x.payPercent === null ? null : Number(x.payPercent),
      })),
      cancellations: r.cancellations.map((c) => ({
        id: c.id,
        reason: c.reason,
        status: c.status,
        instanceId: c.workflowInstanceId,
        createdAt: c.createdAt,
      })),
      can: {
        withdraw: r.status === "pending" && r.requestedBy === ctx.membershipId,
        requestCancellation:
          r.status === "approved" &&
          !started &&
          !r.cancellations.some((c) => c.status === "pending") &&
          ((own && allows(ctx, "self.leave.request")) || onBehalf),
        change: r.status === "approved" && started && onBehalf,
      },
    };
  });
}

// --- Calendar -------------------------------------------------------------------------------------

export type CalendarEntry = {
  requestId: string;
  employeeId: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  typeCode: string;
  typeNameAr: string;
  typeNameEn: string;
  startDate: string;
  endDate: string;
  status: "pending" | "approved";
};

/**
 * Who is on leave in a month (team, department and company views): approved and pending
 * requests of the employees in the member's reach, else only their own.
 */
export async function leaveCalendar(
  db: DbClient,
  ctx: TenantContext,
  q: { month: string; companyId?: string | null; branchId?: string | null; departmentId?: string | null },
): Promise<{ from: string; to: string; entries: CalendarEntry[] }> {
  const from = `${q.month}-01`;
  const to = monthEnd(from);
  const codes = ["leave.calendar.view", "team.leave.view", "self.leave.view"] as const;
  if (!codes.some((c) => allows(ctx, c))) requirePermission(ctx, "leave.calendar.view");
  return inTenant(db, ctx, async (tx) => {
    const filter = await listFilter(tx, ctx, ["leave.calendar.view"], "team.leave.view");
    const own = ctx.employeeId && allows(ctx, "self.leave.view") ? Prisma.sql`e.id = ${ctx.employeeId}::uuid` : null;
    const reach = filter && own ? Prisma.sql`(${filter.sql} OR ${own})` : (filter?.sql ?? own);
    if (!reach) return { from, to, entries: [] };
    const entries = await tx.$queryRaw<CalendarEntry[]>`
      WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))})
      SELECT r.id::text AS "requestId", e.id::text AS "employeeId", e.employee_number AS "employeeNumber", ${NAME},
             t.code AS "typeCode", t.name_ar AS "typeNameAr", t.name_en AS "typeNameEn",
             to_char(r.start_date, 'YYYY-MM-DD') AS "startDate", to_char(r.end_date, 'YYYY-MM-DD') AS "endDate",
             r.status::text AS status
        FROM leave_request r
        JOIN employee e ON e.tenant_id = r.tenant_id AND e.id = r.employee_id
        JOIN leave_type t ON t.tenant_id = r.tenant_id AND t.id = r.leave_type_id
        JOIN p ON p.employee_id = e.id
       WHERE r.tenant_id = ${ctx.tenantId}::uuid AND ${reach}
         AND r.status IN ('pending', 'approved')
         AND r.start_date <= ${to}::date AND r.end_date >= ${from}::date
         ${q.companyId ? Prisma.sql`AND p.company_id = ${q.companyId}::uuid` : Prisma.empty}
         ${q.branchId ? Prisma.sql`AND p.branch_id = ${q.branchId}::uuid` : Prisma.empty}
         ${q.departmentId ? Prisma.sql`AND p.department_id = ${q.departmentId}::uuid` : Prisma.empty}
       ORDER BY e.employee_number, r.start_date
       LIMIT 2000`;
    return { from, to, entries };
  });
}

// --- The request form ----------------------------------------------------------------------------

export type RequestableType = {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  unit: "day" | "half_day" | "hour";
  counting: "working_days" | "calendar_days";
  usesBalance: boolean;
  requiresAttachment: boolean;
  allowAdvance: boolean;
  maxPerRequest: number | null;
};

/**
 * The leave types an employee can ask for: active types of the company they work in today,
 * less those their gender rules out. The other rules are checked on submit.
 */
export async function requestableTypes(
  db: DbClient,
  ctx: TenantContext,
  employeeId: string | null,
): Promise<RequestableType[]> {
  return inTenant(db, ctx, async (tx) => {
    const id = employeeId ?? selfLeaveEmployee(ctx, "self.leave.request");
    if (employeeId && employeeId !== ctx.employeeId) {
      requirePermission(ctx, "leave.request.onbehalf");
      const { target } = await leaveReadable(tx, ctx, employeeId);
      requirePermission(ctx, "leave.request.onbehalf", target);
    }
    const emp = await loadLeaveEmployee(tx, ctx.tenantId, id);
    const today = todayOf(ctx);
    const companyId = emp ? (positionOn(emp, today) ?? positionOn(emp, addDays(today, 1)))?.companyId : null;
    if (!emp || !companyId) return [];
    const types = await tx.leaveType.findMany({
      where: { tenantId: ctx.tenantId, companyId, active: true },
      orderBy: { code: "asc" },
    });
    return types
      .filter((t) => {
        const g = eligibilityOf(t.eligibility).gender;
        return !g || g === emp.gender;
      })
      .map((t) => ({
        id: t.id,
        code: t.code,
        nameAr: t.nameAr,
        nameEn: t.nameEn,
        unit: t.unit,
        counting: t.counting,
        usesBalance: t.usesBalance,
        requiresAttachment: t.requiresAttachment,
        allowAdvance: t.allowAdvance,
        maxPerRequest: t.maxPerRequest === null ? null : Number(t.maxPerRequest),
      }));
  });
}

/**
 * Colleagues who can stand in during the leave (MODULES I "replacement/delegate"): employed
 * people in the requester's department today, or their branch when they have no department.
 * Names and numbers only, the same as the org chart shows.
 */
export async function delegateOptions(
  db: DbClient,
  ctx: TenantContext,
  employeeId: string | null,
): Promise<{ id: string; nameAr: string; nameEn: string }[]> {
  return inTenant(db, ctx, async (tx) => {
    const id = employeeId ?? selfLeaveEmployee(ctx, "self.leave.request");
    if (employeeId && employeeId !== ctx.employeeId) {
      requirePermission(ctx, "leave.request.onbehalf");
      const { target } = await leaveReadable(tx, ctx, employeeId);
      requirePermission(ctx, "leave.request.onbehalf", target);
    }
    return tx.$queryRaw<{ id: string; nameAr: string; nameEn: string }[]>`
      WITH p AS (${positionsSql(ctx.tenantId, todayOf(ctx))}),
           me AS (SELECT company_id, branch_id, department_id FROM p WHERE employee_id = ${id}::uuid)
      SELECT e.id::text AS id,
             e.employee_number || ' · ' || concat_ws(' ', e.first_name_ar, e.family_name_ar) AS "nameAr",
             e.employee_number || ' · ' || concat_ws(' ', e.first_name_en, e.family_name_en) AS "nameEn"
        FROM employee e
        JOIN p ON p.employee_id = e.id
        JOIN me ON me.company_id = p.company_id
             AND (CASE WHEN me.department_id IS NOT NULL THEN p.department_id = me.department_id
                       ELSE p.branch_id IS NOT DISTINCT FROM me.branch_id END)
       WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.deleted_at IS NULL AND e.status <> 'exited'
         AND e.id <> ${id}::uuid
       ORDER BY e.employee_number
       LIMIT 200`;
  });
}
