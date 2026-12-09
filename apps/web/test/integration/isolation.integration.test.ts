// TESTING.md §4 "Cross-tenant generator" (MODULES AC-X1): every DAL operation that takes a
// record ID, called with tenant A's context and a tenant B ID, answers NOT_FOUND and writes
// nothing. New DAL operations are added to OPERATIONS below; the suite runs each one.
import { withTenant } from "@dmhr/database";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import {
  getMember,
  listMembers,
  assignRole,
  deactivateMember,
  reactivateMember,
  removeRoleAssignment,
  resendInvitation,
  revokeInvitation,
  revokeMemberSessions,
  inviteMember,
} from "@/server/dal/members";
import { cloneRole, getRole, saveRole } from "@/server/dal/roles";
import { markNotificationsRead, openNotification } from "@/server/dal/notifications";
import {
  cancelInstance,
  decideTask,
  getInstance,
  reassignTask,
  resubmitInstance,
  saveWorkflowDefinition,
} from "@/server/dal/workflow";
import { listAuditLog } from "@/server/dal/audit-log";
import {
  getBranch,
  pairKiosk,
  saveBranch,
  saveGeofence,
  saveQrStation,
  setBranchActive,
  setGeofenceActive,
  setQrStationActive,
  unpairKiosk,
} from "@/server/dal/organization/branches";
import {
  deleteHoliday,
  getCalendar,
  listCalendars,
  proposeHolidayPreset,
  saveCalendar,
  saveHoliday,
  saveHolidayPreset,
  setCalendarActive,
} from "@/server/dal/organization/calendars";
import {
  confirmLogo,
  getCompany,
  listCompanies,
  removeLogo,
  requestLogoUpload,
  saveCompany,
  setCompanyActive,
} from "@/server/dal/organization/companies";
import { addSettingsVersion, deleteSettingsVersion, listSettingsVersions } from "@/server/dal/organization/settings";
import {
  departmentChart,
  listDepartments,
  listJobs,
  moveDepartment,
  saveDepartment,
  saveDesignation,
  saveGrade,
  savePosition,
  saveTeam,
  setDepartmentActive,
  setDesignationActive,
  setGradeActive,
  setPositionActive,
  setTeamActive,
} from "@/server/dal/organization/structure";
import {
  APP_URL,
  type TestTenant,
  addMember,
  closeClients,
  contextFor,
  createTenant,
  db,
  expectCode,
  openTasks,
  ownerContext,
  publishDefinition,
  submit,
} from "./fixtures";

type Foreign = {
  membershipId: string;
  roleId: string;
  assignmentId: string;
  invitationId: string;
  notificationId: string;
  instanceId: string;
  taskId: string;
  definitionId: string;
  companyId: string;
  branchId: string;
  geofenceId: string;
  qrStationId: string;
  departmentId: string;
  teamId: string;
  designationId: string;
  gradeId: string;
  positionId: string;
  calendarId: string;
  holidayId: string;
  settingsVersionId: string;
};

/** Tenant A's own company and department, for operations that mix in one foreign ID. */
let ownCompanyA: string;
let ownDepartmentA: string;
let ownCalendarA: string;

const NO_ADDRESS = { street: null, building: null, district: null, city: null, postalCode: null };
const company = (crNumber: string, prefix: string) => ({
  nameAr: "شركة",
  nameEn: `Company ${prefix}`,
  crNumber,
  vatNumber: null,
  address: NO_ADDRESS,
  timezone: "Asia/Riyadh",
  workWeek: [0, 1, 2, 3, 4],
  fiscalYearStartMonth: 1,
  employeeNumberPrefix: prefix,
  employeeNumberPadding: 4,
  employeeNumberNext: 1,
});

let A: TestTenant;
let B: TestTenant;
let ctxA: TenantContext;
let ownMemberA: string;
let foreign: Foreign;

async function auditCount(t: TestTenant) {
  return withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
    tx.auditLog.count({ where: { tenantId: t.tenantId } }),
  );
}

beforeAll(async () => {
  [A, B] = await Promise.all([createTenant(), createTenant()]);
  ctxA = await ownerContext(A);
  ownMemberA = (await addMember(A, ["employee"])).membershipId;

  // Tenant B: a member with a role, an open invitation, a pending approval with a task and a notification.
  const ctxB = await ownerContext(B);
  const memberB = await addMember(B, ["hr_admin"], { name: "Approver B" });
  const requesterB = await addMember(B, ["employee"], { name: "Requester B" });
  const assignment = await withTenant(db(), { tenantId: B.tenantId, userId: B.owner.id }, (tx) =>
    tx.membershipRole.findFirstOrThrow({ where: { tenantId: B.tenantId, membershipId: memberB.membershipId } }),
  );
  const { invitationId } = await inviteMember(
    db(),
    ctxB,
    {
      email: "invitee-b@example.com",
      roleGrants: [{ roleId: B.roles.employee, scope: { type: "tenant" }, includeSensitive: false }],
    },
    APP_URL,
  );
  const { definitionId } = await publishDefinition(ctxB, [
    { resolver: { kind: "role", roleId: B.roles.hr_admin }, mode: "single" },
  ]);
  const requesterCtx = await contextFor(requesterB.userId, B.slug);
  const { instanceId } = await submit(requesterCtx);
  const [task] = await openTasks(ctxB, instanceId);
  const notification = await withTenant(db(), { tenantId: B.tenantId, userId: B.owner.id }, (tx) =>
    tx.notification.findFirstOrThrow({ where: { tenantId: B.tenantId, recipientMembershipId: memberB.membershipId } }),
  );

  // Tenant B's organization: a company with one of everything.
  const { companyId } = await saveCompany(db(), ctxB, company("2000000001", "B"));
  const { branchId } = await saveBranch(db(), ctxB, {
    companyId,
    code: "HQ",
    nameAr: "المقر",
    nameEn: "HQ",
    timezone: null,
    address: NO_ADDRESS,
    workCalendarId: null,
  });
  const { geofenceId } = await saveGeofence(db(), ctxB, {
    branchId,
    name: "Gate",
    latitude: 24.7136,
    longitude: 46.6753,
    radiusM: 100,
    accuracyAllowanceM: 50,
  });
  const { qrStationId } = await saveQrStation(db(), ctxB, { branchId, name: "Kiosk", rotationSeconds: 30 });
  const { departmentId } = await saveDepartment(db(), ctxB, {
    companyId,
    parentId: null,
    code: "OPS",
    nameAr: "العمليات",
    nameEn: "Operations",
  });
  const { teamId } = await saveTeam(db(), ctxB, { departmentId, nameAr: "فريق", nameEn: "Team" });
  const { id: designationId } = await saveDesignation(db(), ctxB, {
    companyId,
    code: "ENG",
    nameAr: "مهندس",
    nameEn: "Engineer",
  });
  const { gradeId } = await saveGrade(db(), ctxB, {
    companyId,
    code: "G1",
    nameAr: "درجة",
    nameEn: "Grade 1",
    rank: 1,
    salaryMin: null,
    salaryMax: null,
  });
  const { positionId } = await savePosition(db(), ctxB, {
    companyId,
    departmentId,
    designationId,
    gradeId,
    code: "P1",
    nameAr: "وظيفة",
    nameEn: "Position",
    headcount: 1,
  });
  const calendarId = (await listCalendars(db(), ctxB, companyId)).calendars[0]!.id;
  const { holidayId } = await saveHoliday(db(), ctxB, {
    workCalendarId: calendarId,
    dateFrom: "2030-01-05",
    dateTo: "2030-01-05",
    nameAr: "عطلة",
    nameEn: "Holiday",
    kind: "company",
  });
  const { versionId: settingsVersionId } = await addSettingsVersion(db(), ctxB, {
    companyId,
    area: "general",
    effectiveFrom: "2099-01-01",
    settings: { reportingLineDepth: "ALL" },
  });

  ownCompanyA = (await saveCompany(db(), ctxA, company("2000000002", "A"))).companyId;
  ownDepartmentA = (
    await saveDepartment(db(), ctxA, {
      companyId: ownCompanyA,
      parentId: null,
      code: "OPS",
      nameAr: "العمليات",
      nameEn: "Operations",
    })
  ).departmentId;
  ownCalendarA = (await listCalendars(db(), ctxA, ownCompanyA)).calendars[0]!.id;

  foreign = {
    companyId,
    branchId,
    geofenceId,
    qrStationId,
    departmentId,
    teamId,
    designationId,
    gradeId,
    positionId,
    calendarId,
    holidayId,
    settingsVersionId,
    membershipId: memberB.membershipId,
    roleId: B.roles.payroll_officer,
    assignmentId: assignment.id,
    invitationId,
    notificationId: notification.id,
    instanceId,
    taskId: task!.id,
    definitionId,
  };
});

afterAll(closeClients);

const tenantScope = { type: "tenant" as const };

/** Every DAL operation that accepts a record ID, called with tenant B's IDs. */
const OPERATIONS: [string, (ctx: TenantContext, f: Foreign) => Promise<unknown>][] = [
  ["getMember", (ctx, f) => getMember(db(), ctx, f.membershipId)],
  ["deactivateMember", (ctx, f) => deactivateMember(db(), ctx, f.membershipId)],
  ["reactivateMember", (ctx, f) => reactivateMember(db(), ctx, f.membershipId)],
  ["revokeMemberSessions", (ctx, f) => revokeMemberSessions(db(), ctx, f.membershipId)],
  [
    "assignRole: foreign member",
    (ctx, f) =>
      assignRole(db(), ctx, {
        membershipId: f.membershipId,
        roleId: A.roles.employee,
        scope: tenantScope,
        includeSensitive: false,
      }),
  ],
  [
    "assignRole: foreign role",
    (ctx, f) =>
      assignRole(db(), ctx, {
        membershipId: ownMemberA,
        roleId: f.roleId,
        scope: tenantScope,
        includeSensitive: false,
      }),
  ],
  ["removeRoleAssignment", (ctx, f) => removeRoleAssignment(db(), ctx, f.assignmentId)],
  [
    "inviteMember: foreign role",
    (ctx, f) =>
      inviteMember(
        db(),
        ctx,
        { email: "x@example.com", roleGrants: [{ roleId: f.roleId, scope: tenantScope, includeSensitive: false }] },
        APP_URL,
      ),
  ],
  ["resendInvitation", (ctx, f) => resendInvitation(db(), ctx, f.invitationId, APP_URL)],
  ["revokeInvitation", (ctx, f) => revokeInvitation(db(), ctx, f.invitationId)],
  ["getRole", (ctx, f) => getRole(db(), ctx, f.roleId)],
  [
    "saveRole: edit",
    (ctx, f) => saveRole(db(), ctx, { roleId: f.roleId, nameAr: "مخترق", nameEn: "Hijacked", permissions: [] }),
  ],
  ["cloneRole", (ctx, f) => cloneRole(db(), ctx, { roleId: f.roleId, nameAr: "نسخة", nameEn: "Copy" })],
  ["openNotification", (ctx, f) => openNotification(db(), ctx, f.notificationId)],
  ["getInstance", (ctx, f) => getInstance(db(), ctx, f.instanceId)],
  ["decideTask: approve", (ctx, f) => decideTask(db(), ctx, { taskId: f.taskId, decision: "approved" })],
  ["decideTask: reject", (ctx, f) => decideTask(db(), ctx, { taskId: f.taskId, decision: "rejected", comment: "x" })],
  ["cancelInstance", (ctx, f) => cancelInstance(db(), ctx, { instanceId: f.instanceId })],
  ["resubmitInstance", (ctx, f) => resubmitInstance(db(), ctx, { instanceId: f.instanceId })],
  [
    "reassignTask: foreign task",
    (ctx, f) => reassignTask(db(), ctx, { taskId: f.taskId, toMembershipId: ownMemberA, comment: "x" }),
  ],
  [
    "reassignTask: foreign assignee",
    async (ctx, f) => {
      // A task of tenant A, moved to a member of tenant B.
      const { instanceId } = await submit(await contextFor((await addMember(A, ["employee"])).userId, A.slug));
      const [task] = await openTasks(ctx, instanceId);
      return reassignTask(db(), ctx, { taskId: task!.id, toMembershipId: f.membershipId, comment: "x" });
    },
  ],
  [
    "saveWorkflowDefinition: edit",
    (ctx, f) =>
      saveWorkflowDefinition(db(), ctx, {
        definitionId: f.definitionId,
        subjectType: "test_subject",
        nameAr: "تعريف",
        nameEn: "Definition",
        steps: [{ resolver: { kind: "role", roleId: A.roles.hr_admin } }],
      }),
  ],
  [
    "saveWorkflowDefinition: foreign role",
    (ctx, f) =>
      saveWorkflowDefinition(db(), ctx, {
        subjectType: "test_subject",
        nameAr: "تعريف",
        nameEn: "Definition",
        steps: [{ resolver: { kind: "role", roleId: f.roleId } }],
      }),
  ],
  [
    "saveWorkflowDefinition: foreign member",
    (ctx, f) =>
      saveWorkflowDefinition(db(), ctx, {
        subjectType: "test_subject",
        nameAr: "تعريف",
        nameEn: "Definition",
        steps: [{ resolver: { kind: "member", membershipId: f.membershipId } }],
      }),
  ],
  // Phase 7: companies and organization.
  ["getCompany", (ctx, f) => getCompany(db(), ctx, f.companyId)],
  ["saveCompany: edit", (ctx, f) => saveCompany(db(), ctx, { ...company("2000000003", "X"), companyId: f.companyId })],
  ["setCompanyActive", (ctx, f) => setCompanyActive(db(), ctx, { id: f.companyId, active: false })],
  [
    "requestLogoUpload",
    (ctx, f) =>
      requestLogoUpload(db(), ctx, { companyId: f.companyId, fileName: "x.png", contentType: "image/png", size: 10 }),
  ],
  ["confirmLogo", (ctx, f) => confirmLogo(db(), ctx, { companyId: f.companyId, fileId: f.settingsVersionId })],
  ["removeLogo", (ctx, f) => removeLogo(db(), ctx, f.companyId)],
  ["listSettingsVersions", (ctx, f) => listSettingsVersions(db(), ctx, f.companyId, "general")],
  [
    "addSettingsVersion",
    (ctx, f) =>
      addSettingsVersion(db(), ctx, {
        companyId: f.companyId,
        area: "general",
        effectiveFrom: "2099-02-01",
        settings: { reportingLineDepth: "DIRECT" },
      }),
  ],
  ["deleteSettingsVersion", (ctx, f) => deleteSettingsVersion(db(), ctx, f.settingsVersionId)],
  ["getBranch", (ctx, f) => getBranch(db(), ctx, f.branchId)],
  [
    "saveBranch: foreign company",
    (ctx, f) =>
      saveBranch(db(), ctx, {
        companyId: f.companyId,
        code: "X",
        nameAr: "فرع",
        nameEn: "Branch",
        timezone: null,
        address: NO_ADDRESS,
        workCalendarId: null,
      }),
  ],
  [
    "saveBranch: foreign calendar",
    (ctx, f) =>
      saveBranch(db(), ctx, {
        companyId: ownCompanyA,
        code: "X",
        nameAr: "فرع",
        nameEn: "Branch",
        timezone: null,
        address: NO_ADDRESS,
        workCalendarId: f.calendarId,
      }),
  ],
  ["setBranchActive", (ctx, f) => setBranchActive(db(), ctx, { id: f.branchId, active: false })],
  [
    "saveGeofence",
    (ctx, f) =>
      saveGeofence(db(), ctx, {
        branchId: f.branchId,
        name: "X",
        latitude: 1,
        longitude: 1,
        radiusM: 100,
        accuracyAllowanceM: 50,
      }),
  ],
  ["setGeofenceActive", (ctx, f) => setGeofenceActive(db(), ctx, { id: f.geofenceId, active: false })],
  ["saveQrStation", (ctx, f) => saveQrStation(db(), ctx, { branchId: f.branchId, name: "X", rotationSeconds: 30 })],
  ["pairKiosk", (ctx, f) => pairKiosk(db(), ctx, f.qrStationId)],
  ["unpairKiosk", (ctx, f) => unpairKiosk(db(), ctx, f.qrStationId)],
  ["setQrStationActive", (ctx, f) => setQrStationActive(db(), ctx, { id: f.qrStationId, active: false })],
  ["listDepartments", (ctx, f) => listDepartments(db(), ctx, f.companyId)],
  ["departmentChart", (ctx, f) => departmentChart(db(), ctx, f.companyId)],
  [
    "saveDepartment: foreign company",
    (ctx, f) =>
      saveDepartment(db(), ctx, { companyId: f.companyId, parentId: null, code: "X", nameAr: "قسم", nameEn: "Dept" }),
  ],
  [
    "saveDepartment: foreign parent",
    (ctx, f) =>
      saveDepartment(db(), ctx, {
        companyId: ownCompanyA,
        parentId: f.departmentId,
        code: "X",
        nameAr: "قسم",
        nameEn: "Dept",
      }),
  ],
  ["moveDepartment", (ctx, f) => moveDepartment(db(), ctx, { departmentId: f.departmentId, parentId: null })],
  [
    "moveDepartment: foreign parent",
    (ctx, f) => moveDepartment(db(), ctx, { departmentId: ownDepartmentA, parentId: f.departmentId }),
  ],
  ["setDepartmentActive", (ctx, f) => setDepartmentActive(db(), ctx, { id: f.departmentId, active: false })],
  ["saveTeam", (ctx, f) => saveTeam(db(), ctx, { departmentId: f.departmentId, nameAr: "فريق", nameEn: "X" })],
  ["setTeamActive", (ctx, f) => setTeamActive(db(), ctx, { id: f.teamId, active: false })],
  ["listJobs", (ctx, f) => listJobs(db(), ctx, f.companyId)],
  [
    "saveDesignation",
    (ctx, f) => saveDesignation(db(), ctx, { companyId: f.companyId, code: "X", nameAr: "م", nameEn: "X" }),
  ],
  ["setDesignationActive", (ctx, f) => setDesignationActive(db(), ctx, { id: f.designationId, active: false })],
  [
    "saveGrade",
    (ctx, f) =>
      saveGrade(db(), ctx, {
        gradeId: f.gradeId,
        companyId: ownCompanyA,
        code: "X",
        nameAr: "د",
        nameEn: "X",
        rank: 1,
        salaryMin: null,
        salaryMax: null,
      }),
  ],
  ["setGradeActive", (ctx, f) => setGradeActive(db(), ctx, { id: f.gradeId, active: false })],
  [
    "savePosition: foreign designation",
    (ctx, f) =>
      savePosition(db(), ctx, {
        companyId: ownCompanyA,
        departmentId: ownDepartmentA,
        designationId: f.designationId,
        gradeId: null,
        code: "X",
        nameAr: "و",
        nameEn: "X",
        headcount: 1,
      }),
  ],
  ["setPositionActive", (ctx, f) => setPositionActive(db(), ctx, { id: f.positionId, active: false })],
  ["listCalendars", (ctx, f) => listCalendars(db(), ctx, f.companyId)],
  ["getCalendar", (ctx, f) => getCalendar(db(), ctx, f.calendarId, 2030)],
  [
    "saveCalendar: edit",
    (ctx, f) =>
      saveCalendar(db(), ctx, {
        workCalendarId: f.calendarId,
        companyId: ownCompanyA,
        nameAr: "ت",
        nameEn: "X",
        workWeekOverride: null,
        isDefault: true,
      }),
  ],
  ["setCalendarActive", (ctx, f) => setCalendarActive(db(), ctx, { id: f.calendarId, active: false })],
  [
    "saveHoliday",
    (ctx, f) =>
      saveHoliday(db(), ctx, {
        workCalendarId: f.calendarId,
        dateFrom: "2030-02-01",
        dateTo: "2030-02-01",
        nameAr: "ع",
        nameEn: "X",
        kind: "company",
      }),
  ],
  [
    "saveHoliday: foreign holiday",
    (ctx, f) =>
      saveHoliday(db(), ctx, {
        holidayId: f.holidayId,
        workCalendarId: ownCalendarA,
        dateFrom: "2030-02-01",
        dateTo: "2030-02-01",
        nameAr: "ع",
        nameEn: "X",
        kind: "company",
      }),
  ],
  ["deleteHoliday", (ctx, f) => deleteHoliday(db(), ctx, f.holidayId)],
  ["proposeHolidayPreset", (ctx, f) => proposeHolidayPreset(db(), ctx, { workCalendarId: f.calendarId, year: 2030 })],
  [
    "saveHolidayPreset",
    (ctx, f) =>
      saveHolidayPreset(db(), ctx, {
        workCalendarId: f.calendarId,
        year: 2030,
        holidays: [
          { presetCode: "sa.national_day", dateFrom: "2030-09-23", dateTo: "2030-09-23", nameAr: "ي", nameEn: "X" },
        ],
      }),
  ],
  [
    "assignRole: foreign company scope",
    (ctx, f) =>
      assignRole(db(), ctx, {
        membershipId: ownMemberA,
        roleId: A.roles.hr_officer,
        scope: { type: "company", companyId: f.companyId },
        includeSensitive: false,
      }),
  ],
  [
    "assignRole: foreign department scope",
    (ctx, f) =>
      assignRole(db(), ctx, {
        membershipId: ownMemberA,
        roleId: A.roles.hr_officer,
        scope: { type: "department", departmentId: f.departmentId },
        includeSensitive: false,
      }),
  ],
];

describe("cross-tenant access answers NOT_FOUND and writes nothing", () => {
  beforeAll(async () => {
    // Tenant A needs a definition for the "foreign assignee" case.
    await publishDefinition(ctxA, [{ resolver: { kind: "role", roleId: A.roles.hr_admin }, mode: "single" }]);
  });

  it.each(OPERATIONS)("%s", async (_name, op) => {
    const before = await auditCount(B);
    await expectCode(op(ctxA, foreign), "NOT_FOUND");
    expect(await auditCount(B)).toBe(before);
  });

  it("marking a foreign notification read changes nothing", async () => {
    expect(await markNotificationsRead(db(), ctxA, { ids: [foreign.notificationId] })).toEqual({ updated: 0 });
    const n = await withTenant(db(), { tenantId: B.tenantId, userId: B.owner.id }, (tx) =>
      tx.notification.findUniqueOrThrow({ where: { id: foreign.notificationId } }),
    );
    expect(n.readAt).toBeNull();
  });

  it("tenant B's records are untouched", async () => {
    await withTenant(db(), { tenantId: B.tenantId, userId: B.owner.id }, async (tx) => {
      const m = await tx.tenantMembership.findUniqueOrThrow({ where: { id: foreign.membershipId } });
      expect(m.status).toBe("active");
      expect(m.sessionsRevokedAt).toBeNull();
      const inv = await tx.invitation.findUniqueOrThrow({ where: { id: foreign.invitationId } });
      expect(inv.revokedAt).toBeNull();
      const instance = await tx.workflowInstance.findUniqueOrThrow({ where: { id: foreign.instanceId } });
      expect(instance.status).toBe("pending");
      const role = await tx.role.findUniqueOrThrow({ where: { id: foreign.roleId } });
      expect(role.nameEn).not.toBe("Hijacked");
    });
  });

  it("lists never include another tenant's rows", async () => {
    const members = await listMembers(db(), ctxA);
    expect(members.map((m) => m.membershipId)).not.toContain(foreign.membershipId);
    expect((await listCompanies(db(), ctxA)).map((c) => c.id)).not.toContain(foreign.companyId);
    const log = await listAuditLog(db(), ctxA, { page: 1 });
    expect(log.items.every((e) => e.entityId !== foreign.instanceId)).toBe(true);
  });
});
