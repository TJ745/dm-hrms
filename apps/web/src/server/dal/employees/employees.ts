import "server-only";
import { addDays, canAdd, probationEnd, statusOn } from "@dmhr/business-logic";
import { BILLABLE_EMPLOYEE } from "@dmhr/billing";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import { type PermissionCode, moduleEnabled } from "@dmhr/permissions";
import {
  type BankAccountInput,
  type ContractInput,
  type DependantInput,
  type EmergencyContactInput,
  type EmployeeListQuery,
  type EmployeeProfileInput,
  type EmploymentInput,
  type HireInput,
  type IdentityInput,
  LOGO_MAX_BYTES,
  LOGO_TYPES,
} from "@dmhr/validation";
import { audit, diff } from "../../audit";
import { type TenantContext, allows, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { activateFile, createPendingFile, presignUpload, signedLink, verifyPendingFile } from "../files";
import { allocateEmployeeNumber } from "../organization/companies";
import { departmentPath, isUniqueViolation, lockTenant, reachCompanyIds, reachOf } from "../organization/scope";
import {
  type Position,
  type ViewLevel,
  day,
  employeeFor,
  employeeTarget,
  findEmployee,
  iso,
  isoOrNull,
  listFilter,
  may,
  positionsOf,
  positionsSql,
  requireView,
  todayOf,
} from "./access";
import { readerOf } from "../attendance/access";
import { leaveReaderOf } from "../leave/access";
import { syncContractDocument, syncIdentityDocument } from "./identity-documents";

// ---------------------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------------------

export type Named = { id: string; nameAr: string; nameEn: string };

export const fullNameAr = (e: {
  firstNameAr: string;
  fatherNameAr: string | null;
  grandfatherNameAr: string | null;
  familyNameAr: string;
}) => [e.firstNameAr, e.fatherNameAr, e.grandfatherNameAr, e.familyNameAr].filter(Boolean).join(" ");
export const fullNameEn = (e: {
  firstNameEn: string;
  fatherNameEn: string | null;
  grandfatherNameEn: string | null;
  familyNameEn: string;
}) => [e.firstNameEn, e.fatherNameEn, e.grandfatherNameEn, e.familyNameEn].filter(Boolean).join(" ");

/** Names of the organization units a set of positions points at, in a few queries. */
export async function placeNames(tx: Tx, tenantId: string, positions: Iterable<Partial<Position>>) {
  const ids = { company: new Set<string>(), branch: new Set<string>(), department: new Set<string>() };
  const more = { team: new Set<string>(), position: new Set<string>(), designation: new Set<string>() };
  const extra = { grade: new Set<string>(), category: new Set<string>(), calendar: new Set<string>() };
  const managers = new Set<string>();
  for (const p of positions) {
    if (p.companyId) ids.company.add(p.companyId);
    if (p.branchId) ids.branch.add(p.branchId);
    if (p.departmentId) ids.department.add(p.departmentId);
    if (p.teamId) more.team.add(p.teamId);
    if (p.positionId) more.position.add(p.positionId);
    if (p.designationId) more.designation.add(p.designationId);
    if (p.gradeId) extra.grade.add(p.gradeId);
    if (p.employeeCategoryId) extra.category.add(p.employeeCategoryId);
    if (p.workCalendarId) extra.calendar.add(p.workCalendarId);
    if (p.managerEmployeeId) managers.add(p.managerEmployeeId);
  }
  const sel = { id: true, nameAr: true, nameEn: true } as const;
  const w = (set: Set<string>) => ({ tenantId, id: { in: [...set] } });
  const map = (rows: Named[]) => new Map(rows.map((r) => [r.id, r]));
  // One query at a time: a transaction runs on a single connection.
  const companies = map(await tx.company.findMany({ where: w(ids.company), select: sel }));
  const branches = map(await tx.branch.findMany({ where: w(ids.branch), select: sel }));
  const departments = map(await tx.department.findMany({ where: w(ids.department), select: sel }));
  const teams = map(await tx.team.findMany({ where: w(more.team), select: sel }));
  const positionsById = map(await tx.position.findMany({ where: w(more.position), select: sel }));
  const designations = map(await tx.designation.findMany({ where: w(more.designation), select: sel }));
  const grades = map(await tx.grade.findMany({ where: w(extra.grade), select: sel }));
  const categories = map(await tx.employeeCategory.findMany({ where: w(extra.category), select: sel }));
  const calendars = map(await tx.workCalendar.findMany({ where: w(extra.calendar), select: sel }));
  const managerRows = await tx.employee.findMany({
    where: w(managers),
    select: {
      id: true,
      employeeNumber: true,
      firstNameAr: true,
      fatherNameAr: true,
      grandfatherNameAr: true,
      familyNameAr: true,
      firstNameEn: true,
      fatherNameEn: true,
      grandfatherNameEn: true,
      familyNameEn: true,
    },
  });
  const managerNames = new Map(
    managerRows.map((m) => [
      m.id,
      { id: m.id, number: m.employeeNumber, nameAr: fullNameAr(m), nameEn: fullNameEn(m) },
    ]),
  );
  return {
    companies,
    branches,
    departments,
    teams,
    positions: positionsById,
    designations,
    grades,
    categories,
    calendars,
    managers: managerNames,
  };
}
export type PlaceNames = Awaited<ReturnType<typeof placeNames>>;

export type PlaceView = {
  effectiveFrom: string;
  effectiveTo: string | null;
  company: Named | null;
  branch: Named | null;
  department: Named | null;
  team: Named | null;
  position: Named | null;
  designation: Named | null;
  grade: Named | null;
  category: Named | null;
  workCalendar: Named | null;
  manager: { id: string; number: string; nameAr: string; nameEn: string } | null;
  employmentType: string;
  ids: EmploymentInput;
};

export function placeView(p: Position, n: PlaceNames): PlaceView {
  const get = <T>(m: Map<string, T>, id: string | null) => (id ? (m.get(id) ?? null) : null);
  return {
    effectiveFrom: p.effectiveFrom,
    effectiveTo: p.effectiveTo,
    company: get(n.companies, p.companyId),
    branch: get(n.branches, p.branchId),
    department: get(n.departments, p.departmentId),
    team: get(n.teams, p.teamId),
    position: get(n.positions, p.positionId),
    designation: get(n.designations, p.designationId),
    grade: get(n.grades, p.gradeId),
    category: get(n.categories, p.employeeCategoryId),
    workCalendar: get(n.calendars, p.workCalendarId),
    manager: get(n.managers, p.managerEmployeeId),
    employmentType: p.employmentType,
    ids: {
      companyId: p.companyId,
      branchId: p.branchId,
      departmentId: p.departmentId,
      teamId: p.teamId,
      positionId: p.positionId,
      designationId: p.designationId,
      gradeId: p.gradeId,
      employeeCategoryId: p.employeeCategoryId,
      managerEmployeeId: p.managerEmployeeId,
      employmentType: p.employmentType as EmploymentInput["employmentType"],
      workCalendarId: p.workCalendarId,
    },
  };
}

// ---------------------------------------------------------------------------------------
// List (MODULES E): scope applied in SQL (PERMISSIONS §2, "Lists")
// ---------------------------------------------------------------------------------------

export const EMPLOYEES_PAGE = 50;

export type EmployeeListItem = {
  id: string;
  employeeNumber: string;
  nameAr: string;
  nameEn: string;
  status: string;
  company: Named | null;
  branch: Named | null;
  department: Named | null;
  designation: Named | null;
  limited: boolean;
};

export async function listEmployees(
  db: DbClient,
  ctx: TenantContext,
  query: EmployeeListQuery,
): Promise<{ items: EmployeeListItem[]; total: number; page: number }> {
  if (!allows(ctx, "employee.view") && !allows(ctx, "team.employee.view")) requirePermission(ctx, "employee.view");
  return inTenant(db, ctx, async (tx) => {
    const filter = await listFilter(tx, ctx, ["employee.view"], "team.employee.view");
    if (!filter) return { items: [], total: 0, page: 1 };
    const today = todayOf(ctx);
    const conds: Prisma.Sql[] = [
      Prisma.sql`e.tenant_id = ${ctx.tenantId}::uuid`,
      Prisma.sql`e.deleted_at IS NULL`,
      filter.sql,
    ];
    if (query.status === "current" || !query.status) conds.push(Prisma.sql`e.status <> 'exited'`);
    else conds.push(Prisma.sql`e.status = ${query.status}::employee_status`);
    if (query.companyId) conds.push(Prisma.sql`p.company_id = ${query.companyId}::uuid`);
    if (query.branchId) conds.push(Prisma.sql`p.branch_id = ${query.branchId}::uuid`);
    if (query.departmentId) conds.push(Prisma.sql`p.department_id = ${query.departmentId}::uuid`);
    if (query.q) {
      const like = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conds.push(Prisma.sql`(e.employee_number ILIKE ${like}
        OR concat_ws(' ', e.first_name_ar, e.father_name_ar, e.grandfather_name_ar, e.family_name_ar) ILIKE ${like}
        OR concat_ws(' ', e.first_name_en, e.father_name_en, e.grandfather_name_en, e.family_name_en) ILIKE ${like})`);
    }
    const where = Prisma.join(conds, " AND ");
    const from = Prisma.sql`FROM employee e JOIN (${positionsSql(ctx.tenantId, today)}) p ON p.employee_id = e.id`;
    const counted = await tx.$queryRaw<{ count: bigint }[]>`SELECT count(*) AS count ${from} WHERE ${where}`;
    const total = Number(counted[0]?.count ?? 0);
    const page = Math.min(query.page, Math.max(1, Math.ceil(total / EMPLOYEES_PAGE)));
    const rows = await tx.$queryRaw<
      {
        id: string;
        number: string;
        firstNameAr: string;
        fatherNameAr: string | null;
        grandfatherNameAr: string | null;
        familyNameAr: string;
        firstNameEn: string;
        fatherNameEn: string | null;
        grandfatherNameEn: string | null;
        familyNameEn: string;
        status: string;
        companyId: string;
        branchId: string;
        departmentId: string;
        designationId: string | null;
      }[]
    >`
      SELECT e.id::text AS id, e.employee_number AS number,
             e.first_name_ar AS "firstNameAr", e.father_name_ar AS "fatherNameAr",
             e.grandfather_name_ar AS "grandfatherNameAr", e.family_name_ar AS "familyNameAr",
             e.first_name_en AS "firstNameEn", e.father_name_en AS "fatherNameEn",
             e.grandfather_name_en AS "grandfatherNameEn", e.family_name_en AS "familyNameEn",
             e.status::text AS status, p.company_id::text AS "companyId", p.branch_id::text AS "branchId",
             p.department_id::text AS "departmentId", p.designation_id::text AS "designationId"
      ${from} WHERE ${where}
      ORDER BY e.employee_number
      LIMIT ${EMPLOYEES_PAGE} OFFSET ${(page - 1) * EMPLOYEES_PAGE}`;
    const names = await placeNames(tx, ctx.tenantId, rows);
    const fullReach = new Set<string>();
    // Rows reached only through the reporting line are shown as the limited profile.
    if (!filter.reach.all && filter.reports.size > 0) {
      const inReach = await listFilter(tx, ctx, ["employee.view"]);
      if (inReach) {
        const ids = rows.map((r) => r.id);
        const reached = await tx.$queryRaw<{ id: string }[]>`
          SELECT e.id::text AS id FROM employee e JOIN (${positionsSql(ctx.tenantId, today)}) p ON p.employee_id = e.id
           WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.id = ANY(${ids}::uuid[]) AND ${inReach.sql}`;
        reached.forEach((r) => fullReach.add(r.id));
      }
    }
    return {
      total,
      page,
      items: rows.map((r) => ({
        id: r.id,
        employeeNumber: r.number,
        nameAr: fullNameAr(r),
        nameEn: fullNameEn(r),
        status: r.status,
        company: names.companies.get(r.companyId) ?? null,
        branch: names.branches.get(r.branchId) ?? null,
        department: names.departments.get(r.departmentId) ?? null,
        designation: r.designationId ? (names.designations.get(r.designationId) ?? null) : null,
        limited: !filter.reach.all && filter.reports.has(r.id) && !fullReach.has(r.id),
      })),
    };
  });
}

// ---------------------------------------------------------------------------------------
// One employee: field-level DTO (PERMISSIONS §3, MODULES E AC1)
// ---------------------------------------------------------------------------------------

export type IdentityView = {
  id: string;
  type: string;
  number: string;
  issueDate: string | null;
  expiryDate: string | null;
  expiryHijri: string | null;
};
export type BankAccountView = {
  id: string;
  bankName: string;
  iban: string;
  accountHolder: string;
  effectiveFrom: string;
  effectiveTo: string | null;
};

export type EmployeeDetail = {
  id: string;
  version: number;
  level: ViewLevel;
  employeeNumber: string;
  status: string;
  names: {
    firstNameAr: string;
    fatherNameAr: string | null;
    grandfatherNameAr: string | null;
    familyNameAr: string;
    firstNameEn: string;
    fatherNameEn: string | null;
    grandfatherNameEn: string | null;
    familyNameEn: string;
  };
  nameAr: string;
  nameEn: string;
  workEmail: string | null;
  photoUrl: string | null;
  place: PlaceView | null;
  period: {
    id: string;
    hireDate: string;
    probationEndDate: string | null;
    noticeGivenOn: string | null;
    lastWorkingDay: string | null;
    exitDate: string | null;
    exitType: string | null;
    exitReason: string | null;
  } | null;
  /** Full and self views only. */
  profile: {
    gender: string;
    birthDate: string | null;
    maritalStatus: string | null;
    nationality: string;
    personalEmail: string | null;
    mobile: string | null;
    address: Record<string, string | null>;
    siRegisteredOn: string | null;
  } | null;
  /** Only with employee.identity.view for this employee, or the employee's own. */
  identities: IdentityView[] | null;
  /** Only with employee.bank.view for this employee, or the employee's own. */
  bankAccounts: BankAccountView[] | null;
  account: { linked: boolean; invitationPending: boolean } | null;
  can: {
    update: boolean;
    lifecycle: boolean;
    identityManage: boolean;
    bankManage: boolean;
    documents: boolean;
    invite: boolean;
    /** Phase 9: the attendance and schedule tabs (plan module and the member's reach). */
    attendance: boolean;
    schedule: boolean;
    /** Phase 10: the leave tab, requesting on the employee's behalf, adjusting balances. */
    leave: boolean;
    leaveRequest: boolean;
    leaveAdjust: boolean;
    /** Phase 11: the pay tab (salary or payslips) and the loans tab. */
    pay: boolean;
    loans: boolean;
  };
};

const EMPLOYEE_SELECT = {
  id: true,
  version: true,
  employeeNumber: true,
  status: true,
  firstNameAr: true,
  fatherNameAr: true,
  grandfatherNameAr: true,
  familyNameAr: true,
  firstNameEn: true,
  fatherNameEn: true,
  grandfatherNameEn: true,
  familyNameEn: true,
  gender: true,
  birthDate: true,
  maritalStatus: true,
  nationality: true,
  workEmail: true,
  personalEmail: true,
  mobile: true,
  address: true,
  siRegisteredOn: true,
  photoFile: { select: { storageKey: true, mimeType: true, originalName: true, state: true } },
} as const;

export async function getEmployee(db: DbClient, ctx: TenantContext, employeeId: string): Promise<EmployeeDetail> {
  const result = await inTenant(db, ctx, async (tx) => {
    const found = await tx.employee.findFirst({
      where: { tenantId: ctx.tenantId, id: employeeId, deletedAt: null },
      select: EMPLOYEE_SELECT,
    });
    if (!found) {
      requireView(ctx, { employeeId });
      throw new DomainError("NOT_FOUND");
    }
    const { target, position } = await employeeTarget(tx, ctx, found.id);
    const level = requireView(ctx, target);
    const self = level === "self";
    const seesIdentity = self || may(ctx, "employee.identity.view", target);
    const seesBank = self || may(ctx, "employee.bank.view", target);
    const names = position ? await placeNames(tx, ctx.tenantId, [position]) : null;
    const period = await tx.employmentPeriod.findFirst({
      where: { tenantId: ctx.tenantId, employeeId: found.id },
      orderBy: { hireDate: "desc" },
    });
    const identities = seesIdentity
      ? await tx.employeeIdentity.findMany({
          where: { tenantId: ctx.tenantId, employeeId: found.id, retiredAt: null },
          orderBy: { type: "asc" },
        })
      : null;
    const bank = seesBank
      ? await tx.employeeBankAccount.findMany({
          where: { tenantId: ctx.tenantId, employeeId: found.id },
          orderBy: { effectiveFrom: "desc" },
          take: 5,
        })
      : null;
    // Every read a sensitive permission allows is audited (PERMISSIONS §3); one's own isn't.
    if (!self && (identities || bank)) {
      await audit(tx, ctx, {
        action: "employee.sensitive_read",
        entityType: "employee",
        entityId: found.id,
        changes: { groups: [identities ? "identity" : null, bank ? "bank" : null].filter(Boolean) },
      });
    }
    const membership =
      level === "full"
        ? await tx.tenantMembership.count({ where: { tenantId: ctx.tenantId, employeeId: found.id } })
        : 0;
    const invitation =
      level === "full" && membership === 0
        ? await tx.invitation.count({
            where: {
              tenantId: ctx.tenantId,
              employeeId: found.id,
              acceptedAt: null,
              revokedAt: null,
              expiresAt: { gt: ctx.now() },
            },
          })
        : 0;
    return { found, target, position, level, names, period, identities, bank, membership, invitation };
  });

  const { found, target, position, level, names, period, identities, bank } = result;
  const limited = level === "limited";
  const photo = found.photoFile?.state === "active" ? found.photoFile : null;
  return {
    id: found.id,
    version: found.version,
    level,
    employeeNumber: found.employeeNumber,
    status: found.status,
    names: {
      firstNameAr: found.firstNameAr,
      fatherNameAr: found.fatherNameAr,
      grandfatherNameAr: found.grandfatherNameAr,
      familyNameAr: found.familyNameAr,
      firstNameEn: found.firstNameEn,
      fatherNameEn: found.fatherNameEn,
      grandfatherNameEn: found.grandfatherNameEn,
      familyNameEn: found.familyNameEn,
    },
    nameAr: fullNameAr(found),
    nameEn: fullNameEn(found),
    workEmail: found.workEmail,
    photoUrl: photo ? await signedLink(ctx.tenantId, photo, "inline") : null,
    place: position && names ? placeView(position, names) : null,
    period:
      period && !limited
        ? {
            id: period.id,
            hireDate: iso(period.hireDate),
            probationEndDate: isoOrNull(period.probationEndDate),
            noticeGivenOn: isoOrNull(period.noticeGivenOn),
            lastWorkingDay: isoOrNull(period.lastWorkingDay),
            exitDate: isoOrNull(period.exitDate),
            exitType: period.exitType,
            exitReason: level === "full" ? period.exitReason : null,
          }
        : null,
    profile: limited
      ? null
      : {
          gender: found.gender,
          birthDate: isoOrNull(found.birthDate),
          maritalStatus: found.maritalStatus,
          nationality: found.nationality,
          personalEmail: found.personalEmail,
          mobile: found.mobile,
          address: (found.address ?? {}) as Record<string, string | null>,
          siRegisteredOn: isoOrNull(found.siRegisteredOn),
        },
    identities:
      identities?.map((i) => ({
        id: i.id,
        type: i.type,
        number: i.number,
        issueDate: isoOrNull(i.issueDate),
        expiryDate: isoOrNull(i.expiryDate),
        expiryHijri: i.expiryHijri,
      })) ?? null,
    bankAccounts:
      bank?.map((b) => ({
        id: b.id,
        bankName: b.bankName,
        iban: b.iban,
        accountHolder: b.accountHolder,
        effectiveFrom: iso(b.effectiveFrom),
        effectiveTo: isoOrNull(b.effectiveTo),
      })) ?? null,
    account: level === "full" ? { linked: result.membership > 0, invitationPending: result.invitation > 0 } : null,
    can: {
      update: may(ctx, "employee.update", target),
      lifecycle: may(ctx, "employee.lifecycle.manage", target),
      identityManage: may(ctx, "employee.identity.manage", target),
      bankManage: may(ctx, "employee.bank.manage", target),
      documents: may(ctx, "document.view", target) || (level === "self" && allows(ctx, "self.document.view")),
      invite: may(ctx, "employee.update", target) && result.membership === 0 && found.status !== "exited",
      attendance: moduleEnabled(ctx.access, "attendance.view") && readerOf(ctx, "attendance", target) !== null,
      schedule: moduleEnabled(ctx.access, "schedule.view") && readerOf(ctx, "schedule", target) !== null,
      leave: moduleEnabled(ctx.access, "leave.view") && leaveReaderOf(ctx, target) !== null,
      leaveRequest:
        moduleEnabled(ctx.access, "leave.view") &&
        found.status !== "exited" &&
        (level === "self" ? allows(ctx, "self.leave.request") : may(ctx, "leave.request.onbehalf", target)),
      leaveAdjust: moduleEnabled(ctx.access, "leave.view") && may(ctx, "leave.balance.adjust", target),
      pay:
        moduleEnabled(ctx.access, "payroll.view") &&
        (may(ctx, "employee.salary.view", target) || may(ctx, "payroll.view", target)),
      loans:
        moduleEnabled(ctx.access, "loan.view") && (may(ctx, "loan.view", target) || may(ctx, "loan.manage", target)),
    },
  };
}

/** The member's own employee record (D46), or null when the account isn't linked. */
export async function getMyEmployee(db: DbClient, ctx: TenantContext): Promise<EmployeeDetail | null> {
  if (!ctx.employeeId) return null;
  requirePermission(ctx, "self.profile.view");
  return getEmployee(db, ctx, ctx.employeeId);
}

// ---------------------------------------------------------------------------------------
// Contacts, dependants, contracts, history (tabs)
// ---------------------------------------------------------------------------------------

export async function getEmployeeRelations(db: DbClient, ctx: TenantContext, employeeId: string) {
  return inTenant(db, ctx, async (tx) => {
    const employee = await findEmployee(tx, ctx.tenantId, employeeId);
    const { target } = await employeeTarget(tx, ctx, employee.id);
    const level = requireView(ctx, target);
    if (level === "limited") throw new DomainError("NOT_FOUND");
    const seesIdentity = level === "self" || may(ctx, "employee.identity.view", target);
    const contacts = await tx.emergencyContact.findMany({
      where: { tenantId: ctx.tenantId, employeeId },
      orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      select: { id: true, name: true, relationship: true, phone: true, isPrimary: true },
    });
    const dependants = await tx.dependant.findMany({
      where: { tenantId: ctx.tenantId, employeeId },
      orderBy: { createdAt: "asc" },
    });
    const contracts = await tx.contract.findMany({
      where: { tenantId: ctx.tenantId, employeeId },
      orderBy: { startDate: "desc" },
    });
    return {
      contacts,
      dependants: dependants.map((d) => ({
        id: d.id,
        nameAr: d.nameAr,
        nameEn: d.nameEn,
        relationship: d.relationship,
        birthDate: isoOrNull(d.birthDate),
        identityNumber: seesIdentity ? d.identityNumber : null,
        hasIdentityNumber: d.identityNumber !== null,
      })),
      contracts: contracts.map((c) => ({
        id: c.id,
        type: c.type,
        status: c.status,
        startDate: iso(c.startDate),
        endDate: isoOrNull(c.endDate),
        probationDays: c.probationDays,
        noticeDaysEmployee: c.noticeDaysEmployee,
        noticeDaysEmployer: c.noticeDaysEmployer,
        documentId: c.documentId,
      })),
      seesIdentity,
    };
  });
}

/** Employment history: every record in every period, and the events that wrote them. */
export async function getEmploymentHistory(db: DbClient, ctx: TenantContext, employeeId: string) {
  return inTenant(db, ctx, async (tx) => {
    const { employee } = await employeeFor(tx, ctx, employeeId, "employee.view");
    const periods = await tx.employmentPeriod.findMany({
      where: { tenantId: ctx.tenantId, employeeId: employee.id },
      orderBy: { hireDate: "desc" },
    });
    const records = await tx.employmentRecord.findMany({
      where: { tenantId: ctx.tenantId, employeeId: employee.id },
      orderBy: { effectiveFrom: "desc" },
    });
    const events = await tx.employeeEvent.findMany({
      where: { tenantId: ctx.tenantId, employeeId: employee.id },
      orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        type: true,
        status: true,
        effectiveDate: true,
        note: true,
        workflowInstanceId: true,
        createdAt: true,
        appliedAt: true,
      },
    });
    const positions: Position[] = records.map((r) => ({
      employeeId: r.employeeId,
      recordId: r.id,
      periodId: r.periodId,
      effectiveFrom: iso(r.effectiveFrom),
      effectiveTo: isoOrNull(r.effectiveTo),
      companyId: r.companyId,
      branchId: r.branchId,
      departmentId: r.departmentId,
      teamId: r.teamId,
      positionId: r.positionId,
      designationId: r.designationId,
      gradeId: r.gradeId,
      employeeCategoryId: r.employeeCategoryId,
      managerEmployeeId: r.managerEmployeeId,
      employmentType: r.employmentType,
      workCalendarId: r.workCalendarId,
    }));
    const names = await placeNames(tx, ctx.tenantId, positions);
    return {
      periods: periods.map((p) => ({
        id: p.id,
        hireDate: iso(p.hireDate),
        exitDate: isoOrNull(p.exitDate),
        exitType: p.exitType,
      })),
      records: positions.map((p) => ({ ...placeView(p, names), id: p.recordId, periodId: p.periodId })),
      events: events.map((e) => ({ ...e, effectiveDate: iso(e.effectiveDate) })),
      today: todayOf(ctx),
    };
  });
}

/** Where an employee worked on a date (MODULES E AC2): the record in effect that day, or null. */
export async function employmentOn(db: DbClient, ctx: TenantContext, employeeId: string, on: string) {
  return inTenant(db, ctx, async (tx) => {
    await employeeFor(tx, ctx, employeeId, "employee.view");
    const r = await tx.employmentRecord.findFirst({
      where: {
        tenantId: ctx.tenantId,
        employeeId,
        effectiveFrom: { lte: day(on) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: day(on) } }],
      },
    });
    return r ? { companyId: r.companyId, branchId: r.branchId, departmentId: r.departmentId, recordId: r.id } : null;
  });
}

// ---------------------------------------------------------------------------------------
// Placement checks (hire, transfer, promotion, rehire, import)
// ---------------------------------------------------------------------------------------

/**
 * Everything an employment record points at must be active and belong to the record's
 * company (the composite foreign keys guard the company; this gives friendly errors and
 * checks "active"). The manager must be employed and must not report to this employee on
 * that date (no cycles; the caller holds the reporting lock).
 */
export async function assertPlacement(
  tx: Tx,
  ctx: TenantContext,
  p: EmploymentInput,
  on: string,
  employeeId: string | null,
): Promise<void> {
  const t = ctx.tenantId;
  /**
   * An ID that isn't in this tenant at all reads as missing, as everywhere (MODULES AC-X1); one
   * of this tenant's that is inactive or in another company is a field error.
   */
  const fail = async (field: string, inTenant: PromiseLike<number>): Promise<never> => {
    if ((await inTenant) === 0) throw new DomainError("NOT_FOUND");
    throw new DomainError("VALIDATION", "errors.validation.summary", undefined, {
      [field]: ["errors.employees.placementInvalid"],
    });
  };
  const anywhere = (id: string) => ({ where: { tenantId: t, id } });
  const company = await tx.company.findFirst({ where: { tenantId: t, id: p.companyId, active: true } });
  if (!company) await fail("companyId", tx.company.count(anywhere(p.companyId)));
  const scoped = { tenantId: t, companyId: p.companyId, active: true };
  if ((await tx.branch.count({ where: { ...scoped, id: p.branchId } })) !== 1)
    await fail("branchId", tx.branch.count(anywhere(p.branchId)));
  if ((await tx.department.count({ where: { ...scoped, id: p.departmentId } })) !== 1)
    await fail("departmentId", tx.department.count(anywhere(p.departmentId)));
  if (
    p.teamId &&
    (await tx.team.count({ where: { tenantId: t, departmentId: p.departmentId, id: p.teamId, active: true } })) !== 1
  )
    await fail("teamId", tx.team.count(anywhere(p.teamId)));
  if (
    p.positionId &&
    (await tx.position.count({ where: { ...scoped, departmentId: p.departmentId, id: p.positionId } })) !== 1
  )
    await fail("positionId", tx.position.count(anywhere(p.positionId)));
  if (p.designationId && (await tx.designation.count({ where: { ...scoped, id: p.designationId } })) !== 1)
    await fail("designationId", tx.designation.count(anywhere(p.designationId)));
  if (p.gradeId && (await tx.grade.count({ where: { ...scoped, id: p.gradeId } })) !== 1)
    await fail("gradeId", tx.grade.count(anywhere(p.gradeId)));
  if (
    p.employeeCategoryId &&
    (await tx.employeeCategory.count({ where: { ...scoped, id: p.employeeCategoryId } })) !== 1
  )
    await fail("employeeCategoryId", tx.employeeCategory.count(anywhere(p.employeeCategoryId)));
  if (p.workCalendarId && (await tx.workCalendar.count({ where: { ...scoped, id: p.workCalendarId } })) !== 1)
    await fail("workCalendarId", tx.workCalendar.count(anywhere(p.workCalendarId)));
  if (p.managerEmployeeId) {
    if (p.managerEmployeeId === employeeId) await fail("managerEmployeeId", Promise.resolve(1));
    const m = await tx.employee.findFirst({
      where: { tenantId: t, id: p.managerEmployeeId, deletedAt: null, status: { not: "exited" } },
      select: { id: true },
    });
    if (!m) await fail("managerEmployeeId", tx.employee.count(anywhere(p.managerEmployeeId)));
    if (employeeId && (await reportsTo(tx, t, p.managerEmployeeId, employeeId, on))) {
      throw new DomainError("BUSINESS_RULE", "errors.employees.managerCycle");
    }
  }
}

/** Serialises reporting-line changes in a tenant, so two concurrent changes can't form a cycle. */
export async function lockReporting(tx: Tx, tenantId: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`reporting:${tenantId}`}))::text`;
}

/** Does `employeeId` report (at any level) to `managerId` on the date? */
async function reportsTo(tx: Tx, tenantId: string, employeeId: string, managerId: string, on: string) {
  const rows = await tx.$queryRaw<{ hit: boolean }[]>`
    WITH RECURSIVE pos AS (${positionsSql(tenantId, on)}),
    up AS (
      SELECT p.manager_employee_id AS id, 1 AS depth FROM pos p WHERE p.employee_id = ${employeeId}::uuid
      UNION
      SELECT p.manager_employee_id, u.depth + 1 FROM pos p JOIN up u ON p.employee_id = u.id
       WHERE u.depth < 50 AND p.manager_employee_id IS NOT NULL
    )
    SELECT EXISTS (SELECT 1 FROM up WHERE id = ${managerId}::uuid) AS hit`;
  return rows[0]?.hit === true;
}

/** Employees limit (PRD §4): everyone hired and not exited counts, pre-boarding included. */
export async function assertEmployeeCapacity(tx: Tx, ctx: TenantContext, adding: number): Promise<void> {
  const limit = ctx.entitlements?.limits.active_employees ?? null;
  if (limit === null) return;
  await lockTenant(tx, ctx.tenantId);
  const used = await tx.employee.count({
    where: {
      tenantId: ctx.tenantId,
      deletedAt: null,
      status: { in: [...BILLABLE_EMPLOYEE.status.in, "pre_boarding"] },
    },
  });
  if (!canAdd(used + adding - 1, limit)) throw new DomainError("LIMIT_REACHED", "errors.limits.employees", { limit });
}

/** The target of a placement, for checking the member's scope where the employee will work. */
export async function placementTarget(
  tx: Tx,
  tenantId: string,
  p: { companyId: string; branchId: string; departmentId: string },
) {
  return {
    companyId: p.companyId,
    branchId: p.branchId,
    departmentPath: await departmentPath(tx, tenantId, p.departmentId),
  };
}

const employmentData = (p: EmploymentInput) => ({
  companyId: p.companyId,
  branchId: p.branchId,
  departmentId: p.departmentId,
  teamId: p.teamId,
  positionId: p.positionId,
  designationId: p.designationId,
  gradeId: p.gradeId,
  employeeCategoryId: p.employeeCategoryId,
  managerEmployeeId: p.managerEmployeeId,
  employmentType: p.employmentType,
  workCalendarId: p.workCalendarId,
});
export { employmentData };

// ---------------------------------------------------------------------------------------
// Hire (D45): applied directly by holders of employee.create
// ---------------------------------------------------------------------------------------

const profileData = (input: Omit<EmployeeProfileInput, "employeeId" | "expectedVersion">) => ({
  firstNameAr: input.firstNameAr,
  fatherNameAr: input.fatherNameAr,
  grandfatherNameAr: input.grandfatherNameAr,
  familyNameAr: input.familyNameAr,
  firstNameEn: input.firstNameEn,
  fatherNameEn: input.fatherNameEn,
  grandfatherNameEn: input.grandfatherNameEn,
  familyNameEn: input.familyNameEn,
  gender: input.gender,
  birthDate: input.birthDate ? day(input.birthDate) : null,
  maritalStatus: input.maritalStatus,
  nationality: input.nationality,
  workEmail: input.workEmail,
  personalEmail: input.personalEmail,
  mobile: input.mobile,
  address: input.address as Prisma.InputJsonValue,
  siRegisteredOn: input.siRegisteredOn ? day(input.siRegisteredOn) : null,
});

/**
 * Creates the person, their first period, record, contract and the hire event in one
 * transaction. The number comes from the company's numbering (D21); the status follows from
 * the dates (pre-boarding before the hire date, probation until its end).
 */
export async function hireEmployee(
  db: DbClient,
  ctx: TenantContext,
  input: HireInput,
): Promise<{ employeeId: string; employeeNumber: string }> {
  requirePermission(ctx, "employee.create");
  try {
    return await inTenant(db, ctx, async (tx) => {
      requirePermission(ctx, "employee.create", await placementTarget(tx, ctx.tenantId, input));
      if (input.identityType && input.identityNumber && !allows(ctx, "employee.identity.manage")) {
        requirePermission(ctx, "employee.identity.manage");
      }
      await lockReporting(tx, ctx.tenantId);
      await assertPlacement(tx, ctx, input, input.hireDate, null);
      await assertEmployeeCapacity(tx, ctx, 1);
      const created = await createHire(tx, ctx, input, null);
      await audit(tx, ctx, {
        action: "employee.hire",
        entityType: "employee",
        entityId: created.employeeId,
        changes: { employeeNumber: [null, created.employeeNumber], hireDate: [null, input.hireDate] },
      });
      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new DomainError("CONFLICT", "errors.employees.duplicate");
    throw error;
  }
}

/** The rows of a hire, shared with the import (which checks permissions and capacity once). */
export async function createHire(
  tx: Tx,
  ctx: TenantContext,
  input: HireInput,
  employeeNumber: string | null,
): Promise<{ employeeId: string; employeeNumber: string }> {
  const number = employeeNumber ?? (await allocateEmployeeNumber(tx, ctx.tenantId, input.companyId));
  const probationEndDate = probationEnd(input.hireDate, input.probationDays);
  const status = statusOn(
    { hireDate: input.hireDate, probationEndDate, noticeGivenOn: null, exitDate: null },
    todayOf(ctx),
  );
  const employee = await tx.employee.create({
    data: {
      tenantId: ctx.tenantId,
      employeeNumber: number,
      ...profileData(input),
      status,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    },
    select: { id: true },
  });
  const period = await tx.employmentPeriod.create({
    data: {
      tenantId: ctx.tenantId,
      employeeId: employee.id,
      hireDate: day(input.hireDate),
      probationEndDate: probationEndDate ? day(probationEndDate) : null,
    },
    select: { id: true },
  });
  const event = await tx.employeeEvent.create({
    data: {
      tenantId: ctx.tenantId,
      employeeId: employee.id,
      type: "hire",
      effectiveDate: day(input.hireDate),
      payload: { ...employmentData(input), periodId: period.id } as Prisma.InputJsonValue,
      status: "applied",
      requestedBy: ctx.membershipId,
      appliedAt: ctx.now(),
    },
    select: { id: true },
  });
  await tx.employmentRecord.create({
    data: {
      tenantId: ctx.tenantId,
      employeeId: employee.id,
      periodId: period.id,
      effectiveFrom: day(input.hireDate),
      ...employmentData(input),
      eventId: event.id,
    },
  });
  await tx.contract.create({
    data: {
      tenantId: ctx.tenantId,
      employeeId: employee.id,
      periodId: period.id,
      type: input.contractType,
      startDate: day(input.hireDate),
      endDate: input.contractEndDate ? day(input.contractEndDate) : null,
      probationDays: input.probationDays,
      noticeDaysEmployee: input.noticeDaysEmployee,
      noticeDaysEmployer: input.noticeDaysEmployer,
      createdBy: ctx.userId,
    },
  });
  await syncContractDocument(tx, ctx, employee.id);
  if (input.identityType && input.identityNumber) {
    const identity = await tx.employeeIdentity.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId: employee.id,
        type: input.identityType,
        number: input.identityNumber.toUpperCase(),
        expiryDate: input.expiryDate ? day(input.expiryDate) : null,
        expiryHijri: input.expiryHijri,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    await syncIdentityDocument(tx, ctx, employee.id, identity.id);
  }
  return { employeeId: employee.id, employeeNumber: number };
}

// ---------------------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------------------

export async function updateProfile(db: DbClient, ctx: TenantContext, input: EmployeeProfileInput): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const { employee } = await employeeFor(tx, ctx, input.employeeId, "employee.update", true);
    if (input.expectedVersion && input.expectedVersion !== employee.version) throw new DomainError("CONFLICT");
    const next = profileData(input);
    const before = Object.fromEntries(
      Object.keys(next).map((k) => [k, employee[k as keyof typeof employee]]),
    ) as Record<string, unknown>;
    await tx.employee.update({
      where: { id: employee.id },
      data: { ...next, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: "employee.update",
      entityType: "employee",
      entityId: employee.id,
      changes: diff(before, next as Record<string, unknown>),
    });
  });
}

// ---------------------------------------------------------------------------------------
// Identity (sensitive: employee.identity.*)
// ---------------------------------------------------------------------------------------

/** Adds an identity; one of the same type is retired, so history is kept. */
export async function saveIdentity(db: DbClient, ctx: TenantContext, input: IdentityInput): Promise<void> {
  try {
    await inTenant(db, ctx, async (tx) => {
      const { employee } = await employeeFor(tx, ctx, input.employeeId, "employee.identity.manage", true);
      const current = await tx.employeeIdentity.findFirst({
        where: { tenantId: ctx.tenantId, employeeId: employee.id, type: input.identityType, retiredAt: null },
      });
      if (current) {
        await tx.employeeIdentity.update({ where: { id: current.id }, data: { retiredAt: ctx.now() } });
      }
      const created = await tx.employeeIdentity.create({
        data: {
          tenantId: ctx.tenantId,
          employeeId: employee.id,
          type: input.identityType,
          number: input.identityNumber,
          issueDate: input.issueDate ? day(input.issueDate) : null,
          expiryDate: input.expiryDate ? day(input.expiryDate) : null,
          expiryHijri: input.expiryHijri,
          createdBy: ctx.userId,
        },
        select: { id: true },
      });
      await syncIdentityDocument(tx, ctx, employee.id, created.id);
      // Numbers are sensitive: the audit says what changed, not the values.
      await audit(tx, ctx, {
        action: "employee.identity_save",
        entityType: "employee",
        entityId: employee.id,
        changes: {
          type: input.identityType,
          replaced: current !== null,
          numberChanged: current ? current.number !== input.identityNumber : true,
          expiryDate: [isoOrNull(current?.expiryDate), input.expiryDate],
        },
      });
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new DomainError("CONFLICT", "errors.employees.identityTaken");
    throw error;
  }
}

export async function retireIdentity(db: DbClient, ctx: TenantContext, employeeId: string, identityId: string) {
  await inTenant(db, ctx, async (tx) => {
    const { employee } = await employeeFor(tx, ctx, employeeId, "employee.identity.manage", true);
    const retired = await tx.employeeIdentity.updateMany({
      where: { tenantId: ctx.tenantId, employeeId: employee.id, id: identityId, retiredAt: null },
      data: { retiredAt: ctx.now() },
    });
    if (retired.count === 0) throw new DomainError("NOT_FOUND");
    await audit(tx, ctx, { action: "employee.identity_retire", entityType: "employee", entityId: employee.id });
  });
}

// ---------------------------------------------------------------------------------------
// Bank account (sensitive: employee.bank.*), effective-dated
// ---------------------------------------------------------------------------------------

export async function saveBankAccount(db: DbClient, ctx: TenantContext, input: BankAccountInput): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const { employee } = await employeeFor(tx, ctx, input.employeeId, "employee.bank.manage", true);
    const latest = await tx.employeeBankAccount.findFirst({
      where: { tenantId: ctx.tenantId, employeeId: employee.id },
      orderBy: { effectiveFrom: "desc" },
    });
    if (latest) {
      if (iso(latest.effectiveFrom) >= input.effectiveFrom) {
        throw new DomainError("BUSINESS_RULE", "errors.employees.bankDateOrder", { date: iso(latest.effectiveFrom) });
      }
      await tx.employeeBankAccount.update({
        where: { id: latest.id },
        data: { effectiveTo: day(input.effectiveFrom) },
      });
    }
    await tx.employeeBankAccount.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId: employee.id,
        bankName: input.bankName,
        iban: input.iban,
        accountHolder: input.accountHolder,
        effectiveFrom: day(input.effectiveFrom),
        createdBy: ctx.userId,
      },
    });
    await audit(tx, ctx, {
      action: "employee.bank_save",
      entityType: "employee",
      entityId: employee.id,
      // The IBAN itself stays out of the audit trail: only its last four characters.
      changes: { effectiveFrom: input.effectiveFrom, ibanEnding: input.iban.slice(-4), bankName: input.bankName },
    });
  });
}

// ---------------------------------------------------------------------------------------
// Emergency contacts and dependants
// ---------------------------------------------------------------------------------------

export async function saveEmergencyContact(db: DbClient, ctx: TenantContext, input: EmergencyContactInput) {
  await inTenant(db, ctx, async (tx) => {
    const { employee } = await employeeFor(tx, ctx, input.employeeId, "employee.update", true);
    if (input.isPrimary) {
      await tx.emergencyContact.updateMany({
        where: { tenantId: ctx.tenantId, employeeId: employee.id, isPrimary: true },
        data: { isPrimary: false },
      });
    }
    const data = { name: input.name, relationship: input.relationship, phone: input.phone, isPrimary: input.isPrimary };
    if (input.id) {
      const updated = await tx.emergencyContact.updateMany({
        where: { tenantId: ctx.tenantId, employeeId: employee.id, id: input.id },
        data,
      });
      if (updated.count === 0) throw new DomainError("NOT_FOUND");
    } else {
      await tx.emergencyContact.create({ data: { tenantId: ctx.tenantId, employeeId: employee.id, ...data } });
    }
    await audit(tx, ctx, {
      action: input.id ? "employee.contact_update" : "employee.contact_add",
      entityType: "employee",
      entityId: employee.id,
      changes: data,
    });
  });
}

export async function removeEmergencyContact(db: DbClient, ctx: TenantContext, employeeId: string, id: string) {
  await inTenant(db, ctx, async (tx) => {
    const { employee } = await employeeFor(tx, ctx, employeeId, "employee.update");
    const removed = await tx.emergencyContact.deleteMany({
      where: { tenantId: ctx.tenantId, employeeId: employee.id, id },
    });
    if (removed.count === 0) throw new DomainError("NOT_FOUND");
    await audit(tx, ctx, { action: "employee.contact_remove", entityType: "employee", entityId: employee.id });
  });
}

/**
 * A dependant's ID number is identity data: only holders of employee.identity.manage set it.
 * Others save the rest and leave the stored number as it was.
 */
export async function saveDependant(db: DbClient, ctx: TenantContext, input: DependantInput) {
  await inTenant(db, ctx, async (tx) => {
    const { employee, target } = await employeeFor(tx, ctx, input.employeeId, "employee.update", true);
    const identity = may(ctx, "employee.identity.manage", target);
    if (!identity && input.identityNumber) requirePermission(ctx, "employee.identity.manage", target);
    const data = {
      nameAr: input.nameAr,
      nameEn: input.nameEn,
      relationship: input.relationship,
      birthDate: input.birthDate ? day(input.birthDate) : null,
      ...(identity ? { identityNumber: input.identityNumber } : {}),
    };
    if (input.id) {
      const updated = await tx.dependant.updateMany({
        where: { tenantId: ctx.tenantId, employeeId: employee.id, id: input.id },
        data,
      });
      if (updated.count === 0) throw new DomainError("NOT_FOUND");
    } else {
      await tx.dependant.create({ data: { tenantId: ctx.tenantId, employeeId: employee.id, ...data } });
    }
    await audit(tx, ctx, {
      action: input.id ? "employee.dependant_update" : "employee.dependant_add",
      entityType: "employee",
      entityId: employee.id,
      changes: { nameEn: data.nameEn, relationship: data.relationship },
    });
  });
}

export async function removeDependant(db: DbClient, ctx: TenantContext, employeeId: string, id: string) {
  await inTenant(db, ctx, async (tx) => {
    const { employee } = await employeeFor(tx, ctx, employeeId, "employee.update");
    const removed = await tx.dependant.deleteMany({ where: { tenantId: ctx.tenantId, employeeId: employee.id, id } });
    if (removed.count === 0) throw new DomainError("NOT_FOUND");
    await audit(tx, ctx, { action: "employee.dependant_remove", entityType: "employee", entityId: employee.id });
  });
}

// ---------------------------------------------------------------------------------------
// Contracts: a renewal replaces the active contract; history is kept
// ---------------------------------------------------------------------------------------

export async function renewContract(db: DbClient, ctx: TenantContext, input: ContractInput): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const { employee } = await employeeFor(tx, ctx, input.employeeId, "employee.lifecycle.manage", true);
    const period = await tx.employmentPeriod.findFirst({
      where: { tenantId: ctx.tenantId, employeeId: employee.id, exitDate: null },
    });
    if (!period) throw new DomainError("BUSINESS_RULE", "errors.employees.notEmployed");
    if (input.startDate < iso(period.hireDate)) throw new DomainError("BUSINESS_RULE", "errors.employees.beforeHire");
    const active = await tx.contract.findFirst({
      where: { tenantId: ctx.tenantId, employeeId: employee.id, status: "active" },
    });
    if (active) {
      if (iso(active.startDate) >= input.startDate) {
        throw new DomainError("BUSINESS_RULE", "errors.employees.contractDateOrder", { date: iso(active.startDate) });
      }
      const dayBefore = addDays(input.startDate, -1);
      await tx.contract.update({
        where: { id: active.id },
        data: {
          status: "renewed",
          endDate: active.endDate && iso(active.endDate) < dayBefore ? active.endDate : day(dayBefore),
          version: { increment: 1 },
        },
      });
    }
    const created = await tx.contract.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId: employee.id,
        periodId: period.id,
        type: input.contractType,
        startDate: day(input.startDate),
        endDate: input.contractEndDate ? day(input.contractEndDate) : null,
        probationDays: input.probationDays,
        noticeDaysEmployee: input.noticeDaysEmployee,
        noticeDaysEmployer: input.noticeDaysEmployer,
        renewedFromId: active?.id ?? null,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    await syncContractDocument(tx, ctx, employee.id);
    await audit(tx, ctx, {
      action: "employee.contract_renew",
      entityType: "contract",
      entityId: created.id,
      changes: {
        employeeId: employee.id,
        startDate: input.startDate,
        endDate: input.contractEndDate,
        type: input.contractType,
      },
    });
  });
}

// ---------------------------------------------------------------------------------------
// Photo (MODULES E profile): PNG or JPG up to 2 MB, like company logos
// ---------------------------------------------------------------------------------------

export async function requestPhotoUpload(
  db: DbClient,
  ctx: TenantContext,
  input: { employeeId: string; fileName: string; contentType: (typeof LOGO_TYPES)[number]; size: number },
): Promise<{ fileId: string; uploadUrl: string }> {
  const file = await inTenant(db, ctx, async (tx) => {
    await employeeFor(tx, ctx, input.employeeId, "employee.update");
    return createPendingFile(tx, ctx, {
      area: "photos",
      purpose: "employee_photo",
      fileName: input.fileName,
      contentType: input.contentType,
      size: input.size,
    });
  });
  return { fileId: file.id, uploadUrl: await presignUpload(file, input.contentType, input.size) };
}

export async function confirmPhoto(db: DbClient, ctx: TenantContext, input: { employeeId: string; fileId: string }) {
  await inTenant(db, ctx, (tx) => employeeFor(tx, ctx, input.employeeId, "employee.update"));
  const file = await verifyPendingFile(db, ctx, {
    fileId: input.fileId,
    purpose: "employee_photo",
    maxBytes: LOGO_MAX_BYTES,
  });
  if (!(LOGO_TYPES as readonly string[]).includes(file.mimeType))
    throw new DomainError("BUSINESS_RULE", "errors.files.typeMismatch");
  await inTenant(db, ctx, async (tx) => {
    const { employee } = await employeeFor(tx, ctx, input.employeeId, "employee.update", true);
    await activateFile(tx, ctx, file.id);
    if (employee.photoFileId) {
      await tx.fileObject.updateMany({
        where: { tenantId: ctx.tenantId, id: employee.photoFileId, state: "active" },
        data: { state: "deleted", deletedAt: ctx.now() },
      });
    }
    await tx.employee.update({
      where: { id: employee.id },
      data: { photoFileId: file.id, updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, {
      action: "employee.photo_set",
      entityType: "employee",
      entityId: employee.id,
      changes: { photoFileId: [employee.photoFileId, file.id] },
    });
  });
}

// ---------------------------------------------------------------------------------------
// Form options
// ---------------------------------------------------------------------------------------

export type PlacementOptions = {
  companies: (Named & { numberPreview: string })[];
  branches: (Named & { companyId: string; code: string })[];
  departments: (Named & { companyId: string; parentId: string | null; code: string })[];
  teams: (Named & { departmentId: string })[];
  positions: (Named & { companyId: string; departmentId: string; code: string })[];
  designations: (Named & { companyId: string; code: string })[];
  grades: (Named & { companyId: string; code: string })[];
  categories: (Named & { companyId: string; code: string })[];
  calendars: (Named & { companyId: string })[];
};

/**
 * Active organization units of the companies the member may place employees in (hire,
 * transfer, rehire, import). Names only: placements are checked again on saving.
 */
export async function placementOptions(
  db: DbClient,
  ctx: TenantContext,
  code: PermissionCode = "employee.create",
): Promise<PlacementOptions> {
  requirePermission(ctx, code);
  return inTenant(db, ctx, async (tx) => {
    const companyIds = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, [code]));
    const inCompanies = companyIds === null ? {} : { companyId: { in: companyIds } };
    const t = ctx.tenantId;
    const sel = { id: true, nameAr: true, nameEn: true } as const;
    const companies = await tx.company.findMany({
      where: { tenantId: t, active: true, ...(companyIds === null ? {} : { id: { in: companyIds } }) },
      select: { ...sel, employeeNumberPrefix: true, employeeNumberNext: true, employeeNumberPadding: true },
      orderBy: { createdAt: "asc" },
    });
    const base = { tenantId: t, active: true, ...inCompanies };
    const withCode = { ...sel, companyId: true, code: true } as const;
    return {
      companies: companies.map((c) => ({
        id: c.id,
        nameAr: c.nameAr,
        nameEn: c.nameEn,
        numberPreview: `${c.employeeNumberPrefix}${String(c.employeeNumberNext).padStart(c.employeeNumberPadding, "0")}`,
      })),
      branches: await tx.branch.findMany({ where: base, select: withCode, orderBy: { code: "asc" } }),
      departments: await tx.department.findMany({
        where: base,
        select: { ...withCode, parentId: true },
        orderBy: { code: "asc" },
      }),
      teams: await tx.team.findMany({
        where: { tenantId: t, active: true, department: { active: true, ...inCompanies } },
        select: { ...sel, departmentId: true },
        orderBy: { nameEn: "asc" },
      }),
      positions: await tx.position.findMany({
        where: base,
        select: { ...withCode, departmentId: true },
        orderBy: { code: "asc" },
      }),
      designations: await tx.designation.findMany({ where: base, select: withCode, orderBy: { code: "asc" } }),
      grades: await tx.grade.findMany({ where: base, select: withCode, orderBy: { rank: "asc" } }),
      categories: await tx.employeeCategory.findMany({ where: base, select: withCode, orderBy: { code: "asc" } }),
      calendars: await tx.workCalendar.findMany({
        where: base,
        select: { ...sel, companyId: true },
        orderBy: { nameEn: "asc" },
      }),
    };
  });
}

export type EmployeeChoice = { id: string; number: string; nameAr: string; nameEn: string; companyId: string };

/**
 * Current employees to pick as a manager, branch manager, department head or team lead: names
 * and numbers only (the org chart shows as much). Limited to companies the member works on
 * with one of `codes`.
 */
export async function employeeChoices(
  db: DbClient,
  ctx: TenantContext,
  codes: readonly PermissionCode[],
): Promise<EmployeeChoice[]> {
  if (!codes.some((c) => allows(ctx, c))) requirePermission(ctx, codes[0]!);
  return inTenant(db, ctx, async (tx) => {
    const companyIds = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, codes));
    const today = todayOf(ctx);
    const rows = await tx.$queryRaw<
      {
        id: string;
        number: string;
        companyId: string;
        firstNameAr: string;
        fatherNameAr: string | null;
        grandfatherNameAr: string | null;
        familyNameAr: string;
        firstNameEn: string;
        fatherNameEn: string | null;
        grandfatherNameEn: string | null;
        familyNameEn: string;
      }[]
    >`
      SELECT e.id::text AS id, e.employee_number AS number, p.company_id::text AS "companyId",
             e.first_name_ar AS "firstNameAr", e.father_name_ar AS "fatherNameAr",
             e.grandfather_name_ar AS "grandfatherNameAr", e.family_name_ar AS "familyNameAr",
             e.first_name_en AS "firstNameEn", e.father_name_en AS "fatherNameEn",
             e.grandfather_name_en AS "grandfatherNameEn", e.family_name_en AS "familyNameEn"
        FROM employee e JOIN (${positionsSql(ctx.tenantId, today)}) p ON p.employee_id = e.id
       WHERE e.tenant_id = ${ctx.tenantId}::uuid AND e.deleted_at IS NULL AND e.status <> 'exited'
         ${companyIds === null ? Prisma.empty : Prisma.sql`AND p.company_id = ANY(${companyIds}::uuid[])`}
       ORDER BY e.employee_number
       LIMIT 2000`;
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      companyId: r.companyId,
      nameAr: fullNameAr(r),
      nameEn: fullNameEn(r),
    }));
  });
}

/** For tests and reports: positions of employees on a date, without names. */
export async function positionsOn(db: DbClient, ctx: TenantContext, employeeIds: string[], on: string) {
  requirePermission(ctx, "employee.view");
  return inTenant(db, ctx, (tx) => positionsOf(tx, ctx.tenantId, employeeIds, on));
}

export type ListFilterOptions = {
  companies: Named[];
  branches: (Named & { companyId: string })[];
  departments: (Named & { companyId: string })[];
};

/**
 * Companies, branches and departments to filter the employee list by: those in the member's
 * `employee.view` reach. A manager who sees only their team gets none (search only).
 */
export async function listFilterOptions(db: DbClient, ctx: TenantContext): Promise<ListFilterOptions> {
  if (!allows(ctx, "employee.view")) {
    if (!allows(ctx, "team.employee.view")) requirePermission(ctx, "employee.view");
    return { companies: [], branches: [], departments: [] };
  }
  return inTenant(db, ctx, async (tx) => {
    const companyIds = await reachCompanyIds(tx, ctx, await reachOf(tx, ctx, ["employee.view"]));
    const inCompanies = companyIds === null ? {} : { companyId: { in: companyIds } };
    const sel = { id: true, nameAr: true, nameEn: true } as const;
    return {
      companies: await tx.company.findMany({
        where: { tenantId: ctx.tenantId, ...(companyIds === null ? {} : { id: { in: companyIds } }) },
        select: sel,
        orderBy: { createdAt: "asc" },
      }),
      branches: await tx.branch.findMany({
        where: { tenantId: ctx.tenantId, ...inCompanies },
        select: { ...sel, companyId: true },
        orderBy: { code: "asc" },
      }),
      departments: await tx.department.findMany({
        where: { tenantId: ctx.tenantId, ...inCompanies },
        select: { ...sel, companyId: true },
        orderBy: { code: "asc" },
      }),
    };
  });
}
