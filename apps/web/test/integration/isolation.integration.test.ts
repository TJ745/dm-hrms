// TESTING.md §4 "Cross-tenant generator" (MODULES AC-X1): every DAL operation that takes a
// record ID, called with tenant A's context and a tenant B ID, answers NOT_FOUND and writes
// nothing. New DAL operations are added to OPERATIONS below; the suite runs each one.
import { addDays } from "@dmhr/business-logic";
import { withTenant } from "@dmhr/database";
import {
  bankAccountInput,
  contractInput,
  dependantInput,
  documentCategoryInput,
  documentUpdateInput,
  documentUploadInput,
  emergencyContactInput,
  employeeProfileInput,
  exitInput,
  hireInput,
  identityInput,
  rehireInput,
} from "@dmhr/validation";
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
  inviteEmployee,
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
import "@/server/dal/subjects";
import {
  confirmDocumentUpload,
  deleteDocument,
  documentLink,
  listCompanyDocuments,
  listDocumentCategories,
  listDocumentVersions,
  listEmployeeDocuments,
  requestDocumentFromEmployee,
  requestDocumentUpload,
  saveDocumentCategory,
  setDocumentCategoryActive,
  updateDocument,
} from "@/server/dal/documents";
import {
  confirmPhoto,
  employmentOn,
  getEmployee,
  getEmployeeRelations,
  getEmploymentHistory,
  hireEmployee,
  listEmployees,
  removeDependant,
  removeEmergencyContact,
  renewContract,
  requestPhotoUpload,
  retireIdentity,
  saveBankAccount,
  saveDependant,
  saveEmergencyContact,
  saveIdentity,
  updateProfile,
} from "@/server/dal/employees/employees";
import { commitImport, getImportBatch, requestImportUpload, validateImport } from "@/server/dal/employees/import";
import {
  changeEmployment,
  getEvent,
  lifecycleState,
  orgHeads,
  peopleChart,
  rehireEmployee,
  setOrgHead,
  submitConfirmation,
  submitExit,
  submitProbationExtension,
  withdrawEmploymentChange,
} from "@/server/dal/employees/lifecycle";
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
  // Phase 8: employees and documents.
  employeeId: string;
  identityId: string;
  contactId: string;
  dependantId: string;
  eventId: string;
  categoryId: string;
  documentId: string;
  versionId: string;
  fileId: string;
  batchId: string;
};

/** Tenant A's own company and department, for operations that mix in one foreign ID. */
let ownCompanyA: string;
let ownDepartmentA: string;
let ownCalendarA: string;
/** Tenant A's own branch, employee and document category, for the same reason. */
let ownBranchA: string;
let ownEmployeeA: string;
let ownCategoryA: string;

/** Business dates are Riyadh dates (D45). */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
const PERSON = {
  firstNameAr: "سارة",
  familyNameAr: "الاختبار",
  firstNameEn: "Sara",
  familyNameEn: "Test",
  gender: "female",
  nationality: "SA",
  address: {},
};
const hire = (companyId: string, branchId: string, departmentId: string) =>
  hireInput.parse({ ...PERSON, companyId, branchId, departmentId, hireDate: addDays(today(), -30) });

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
  ownBranchA = (
    await saveBranch(db(), ctxA, {
      companyId: ownCompanyA,
      code: "HQ",
      nameAr: "المقر",
      nameEn: "HQ",
      timezone: null,
      address: NO_ADDRESS,
      workCalendarId: null,
    })
  ).branchId;
  ownEmployeeA = (await hireEmployee(db(), ctxA, hire(ownCompanyA, ownBranchA, ownDepartmentA))).employeeId;
  ownCategoryA = (await listDocumentCategories(db(), ctxA)).find((c) => c.code === "certificate")!.id;

  // Tenant B's employee, with one of everything.
  const { employeeId } = await hireEmployee(db(), ctxB, hire(companyId, branchId, departmentId));
  await saveIdentity(
    db(),
    ctxB,
    identityInput.parse({ employeeId, identityType: "national_id", identityNumber: "1000000008" }),
  );
  await saveEmergencyContact(
    db(),
    ctxB,
    emergencyContactInput.parse({ employeeId, name: "Contact", relationship: "Sister", phone: "+966500000001" }),
  );
  await saveDependant(
    db(),
    ctxB,
    dependantInput.parse({ employeeId, nameAr: "تابع", nameEn: "Dependant", relationship: "Son" }),
  );
  const { eventId } = await changeEmployment(db(), ctxB, {
    employeeId,
    type: "transfer",
    effectiveDate: addDays(today(), 30),
    companyId,
    branchId,
    departmentId,
    teamId: null,
    positionId: null,
    designationId: null,
    gradeId: null,
    employeeCategoryId: null,
    managerEmployeeId: null,
    employmentType: "full_time",
    workCalendarId: null,
    note: null,
  });
  const categoryId = (await listDocumentCategories(db(), ctxB)).find((c) => c.code === "certificate")!.id;
  const { documentId } = await requestDocumentFromEmployee(db(), ctxB, {
    employeeId,
    categoryId,
    title: "Degree",
    requestNote: null,
  });
  const { fileId } = await requestDocumentUpload(
    db(),
    ctxB,
    documentUploadInput.parse({
      mode: "version",
      documentId,
      fileName: "d.pdf",
      contentType: "application/pdf",
      size: 10,
    }),
  );
  const { fileId: importFileId } = await requestImportUpload(db(), ctxB, {
    fileName: "people.xlsx",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: 10,
  });
  // A version and an import batch need a stored file; their rows are enough to test isolation.
  const { identityId, contactId, dependantId, versionId, batchId } = await withTenant(
    db(),
    { tenantId: B.tenantId, userId: B.owner.id },
    async (tx) => {
      const where = { tenantId: B.tenantId, employeeId };
      const version = await tx.documentVersion.create({
        data: { tenantId: B.tenantId, documentId, version: 1, fileId },
      });
      const batch = await tx.importBatch.create({
        data: { tenantId: B.tenantId, kind: "employees", fileId: importFileId, status: "validated" },
      });
      return {
        identityId: (await tx.employeeIdentity.findFirstOrThrow({ where })).id,
        contactId: (await tx.emergencyContact.findFirstOrThrow({ where })).id,
        dependantId: (await tx.dependant.findFirstOrThrow({ where })).id,
        versionId: version.id,
        batchId: batch.id,
      };
    },
  );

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
    employeeId,
    identityId,
    contactId,
    dependantId,
    eventId,
    categoryId,
    documentId,
    versionId,
    fileId,
    batchId,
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
  // Phase 8: employees (MODULES E).
  ["getEmployee", (ctx, f) => getEmployee(db(), ctx, f.employeeId)],
  ["getEmployeeRelations", (ctx, f) => getEmployeeRelations(db(), ctx, f.employeeId)],
  ["getEmploymentHistory", (ctx, f) => getEmploymentHistory(db(), ctx, f.employeeId)],
  ["employmentOn", (ctx, f) => employmentOn(db(), ctx, f.employeeId, today())],
  ["hireEmployee: foreign company", (ctx, f) => hireEmployee(db(), ctx, hire(f.companyId, f.branchId, f.departmentId))],
  [
    "hireEmployee: foreign manager",
    (ctx, f) =>
      hireEmployee(db(), ctx, { ...hire(ownCompanyA, ownBranchA, ownDepartmentA), managerEmployeeId: f.employeeId }),
  ],
  [
    "updateProfile",
    (ctx, f) =>
      updateProfile(db(), ctx, employeeProfileInput.parse({ ...PERSON, employeeId: f.employeeId, expectedVersion: 1 })),
  ],
  [
    "saveIdentity",
    (ctx, f) =>
      saveIdentity(
        db(),
        ctx,
        identityInput.parse({ employeeId: f.employeeId, identityType: "passport", identityNumber: "A1234567" }),
      ),
  ],
  ["retireIdentity", (ctx, f) => retireIdentity(db(), ctx, f.employeeId, f.identityId)],
  ["retireIdentity: foreign identity", (ctx, f) => retireIdentity(db(), ctx, ownEmployeeA, f.identityId)],
  [
    "saveBankAccount",
    (ctx, f) =>
      saveBankAccount(
        db(),
        ctx,
        bankAccountInput.parse({
          employeeId: f.employeeId,
          bankName: "Bank",
          iban: "SA0380000000608010167519",
          accountHolder: "X",
          effectiveFrom: today(),
        }),
      ),
  ],
  [
    "saveEmergencyContact",
    (ctx, f) =>
      saveEmergencyContact(
        db(),
        ctx,
        emergencyContactInput.parse({ employeeId: f.employeeId, name: "X", relationship: "X", phone: "+966500000002" }),
      ),
  ],
  [
    "saveEmergencyContact: foreign contact",
    (ctx, f) =>
      saveEmergencyContact(
        db(),
        ctx,
        emergencyContactInput.parse({
          id: f.contactId,
          employeeId: ownEmployeeA,
          name: "X",
          relationship: "X",
          phone: "+966500000002",
        }),
      ),
  ],
  ["removeEmergencyContact", (ctx, f) => removeEmergencyContact(db(), ctx, f.employeeId, f.contactId)],
  ["removeEmergencyContact: foreign contact", (ctx, f) => removeEmergencyContact(db(), ctx, ownEmployeeA, f.contactId)],
  [
    "saveDependant",
    (ctx, f) =>
      saveDependant(
        db(),
        ctx,
        dependantInput.parse({ employeeId: f.employeeId, nameAr: "ت", nameEn: "X", relationship: "X" }),
      ),
  ],
  [
    "saveDependant: foreign dependant",
    (ctx, f) =>
      saveDependant(
        db(),
        ctx,
        dependantInput.parse({
          id: f.dependantId,
          employeeId: ownEmployeeA,
          nameAr: "ت",
          nameEn: "X",
          relationship: "X",
        }),
      ),
  ],
  ["removeDependant", (ctx, f) => removeDependant(db(), ctx, f.employeeId, f.dependantId)],
  ["removeDependant: foreign dependant", (ctx, f) => removeDependant(db(), ctx, ownEmployeeA, f.dependantId)],
  [
    "renewContract",
    (ctx, f) => renewContract(db(), ctx, contractInput.parse({ employeeId: f.employeeId, startDate: today() })),
  ],
  [
    "requestPhotoUpload",
    (ctx, f) =>
      requestPhotoUpload(db(), ctx, {
        employeeId: f.employeeId,
        fileName: "p.png",
        contentType: "image/png",
        size: 10,
      }),
  ],
  ["confirmPhoto", (ctx, f) => confirmPhoto(db(), ctx, { employeeId: f.employeeId, fileId: f.fileId })],
  ["confirmPhoto: foreign file", (ctx, f) => confirmPhoto(db(), ctx, { employeeId: ownEmployeeA, fileId: f.fileId })],
  [
    "inviteEmployee",
    (ctx, f) => inviteEmployee(db(), ctx, { employeeId: f.employeeId, email: "x@example.com" }, APP_URL),
  ],
  // Lifecycle (D45) and organization heads (D41).
  [
    "changeEmployment",
    (ctx, f) =>
      changeEmployment(db(), ctx, {
        employeeId: f.employeeId,
        type: "transfer",
        effectiveDate: addDays(today(), 40),
        companyId: f.companyId,
        branchId: f.branchId,
        departmentId: f.departmentId,
        teamId: null,
        positionId: null,
        designationId: null,
        gradeId: null,
        employeeCategoryId: null,
        managerEmployeeId: null,
        employmentType: "full_time",
        workCalendarId: null,
        note: null,
      }),
  ],
  [
    "changeEmployment: foreign department",
    (ctx, f) =>
      changeEmployment(db(), ctx, {
        employeeId: ownEmployeeA,
        type: "transfer",
        effectiveDate: addDays(today(), 40),
        companyId: ownCompanyA,
        branchId: ownBranchA,
        departmentId: f.departmentId,
        teamId: null,
        positionId: null,
        designationId: null,
        gradeId: null,
        employeeCategoryId: null,
        managerEmployeeId: null,
        employmentType: "full_time",
        workCalendarId: null,
        note: null,
      }),
  ],
  ["withdrawEmploymentChange", (ctx, f) => withdrawEmploymentChange(db(), ctx, f.eventId)],
  ["getEvent", (ctx, f) => getEvent(db(), ctx, f.eventId)],
  ["lifecycleState", (ctx, f) => lifecycleState(db(), ctx, f.employeeId)],
  [
    "submitConfirmation",
    (ctx, f) => submitConfirmation(db(), ctx, { employeeId: f.employeeId, effectiveDate: today(), note: null }),
  ],
  [
    "submitProbationExtension",
    (ctx, f) =>
      submitProbationExtension(db(), ctx, { employeeId: f.employeeId, newEndDate: addDays(today(), 70), note: "x" }),
  ],
  [
    "submitExit",
    (ctx, f) =>
      submitExit(
        db(),
        ctx,
        exitInput.parse({
          employeeId: f.employeeId,
          kind: "termination",
          noticeGivenOn: today(),
          lastWorkingDay: today(),
          exitDate: today(),
          exitType: "termination",
          reason: "x",
          idempotencyKey: crypto.randomUUID(),
        }),
      ),
  ],
  [
    "rehireEmployee",
    (ctx, f) =>
      rehireEmployee(
        db(),
        ctx,
        rehireInput.parse({
          employeeId: f.employeeId,
          hireDate: addDays(today(), 10),
          companyId: ownCompanyA,
          branchId: ownBranchA,
          departmentId: ownDepartmentA,
        }),
      ),
  ],
  [
    "setOrgHead: foreign branch",
    (ctx, f) => setOrgHead(db(), ctx, { kind: "branch", id: f.branchId, employeeId: null }),
  ],
  [
    "setOrgHead: foreign head",
    (ctx, f) => setOrgHead(db(), ctx, { kind: "department", id: ownDepartmentA, employeeId: f.employeeId }),
  ],
  ["orgHeads", (ctx, f) => orgHeads(db(), ctx, f.companyId)],
  ["peopleChart", (ctx, f) => peopleChart(db(), ctx, { companyId: f.companyId, asOf: today() })],
  // Import (MODULES E AC3).
  ["validateImport: foreign file", (ctx, f) => validateImport(db(), ctx, { fileId: f.fileId, companyId: ownCompanyA })],
  ["getImportBatch", (ctx, f) => getImportBatch(db(), ctx, f.batchId)],
  ["commitImport", (ctx, f) => commitImport(db(), ctx, f.batchId)],
  // Documents (MODULES F).
  [
    "saveDocumentCategory: edit",
    (ctx, f) =>
      saveDocumentCategory(
        db(),
        ctx,
        documentCategoryInput.parse({
          id: f.categoryId,
          code: "hijacked",
          nameAr: "م",
          nameEn: "Hijacked",
          tracksExpiry: false,
        }),
      ),
  ],
  ["setDocumentCategoryActive", (ctx, f) => setDocumentCategoryActive(db(), ctx, f.categoryId, false)],
  ["listEmployeeDocuments", (ctx, f) => listEmployeeDocuments(db(), ctx, f.employeeId)],
  ["listCompanyDocuments", (ctx, f) => listCompanyDocuments(db(), ctx, f.companyId)],
  ["listDocumentVersions", (ctx, f) => listDocumentVersions(db(), ctx, f.documentId)],
  [
    "requestDocumentUpload: foreign employee",
    (ctx, f) =>
      requestDocumentUpload(
        db(),
        ctx,
        documentUploadInput.parse({
          mode: "new",
          ownerType: "employee",
          employeeId: f.employeeId,
          categoryId: ownCategoryA,
          title: "X",
          fileName: "x.pdf",
          contentType: "application/pdf",
          size: 10,
        }),
      ),
  ],
  [
    "requestDocumentUpload: foreign category",
    (ctx, f) =>
      requestDocumentUpload(
        db(),
        ctx,
        documentUploadInput.parse({
          mode: "new",
          ownerType: "employee",
          employeeId: ownEmployeeA,
          categoryId: f.categoryId,
          title: "X",
          fileName: "x.pdf",
          contentType: "application/pdf",
          size: 10,
        }),
      ),
  ],
  [
    "requestDocumentUpload: foreign document",
    (ctx, f) =>
      requestDocumentUpload(
        db(),
        ctx,
        documentUploadInput.parse({
          mode: "version",
          documentId: f.documentId,
          fileName: "x.pdf",
          contentType: "application/pdf",
          size: 10,
        }),
      ),
  ],
  [
    "confirmDocumentUpload",
    (ctx, f) =>
      confirmDocumentUpload(
        db(),
        ctx,
        documentUploadInput.parse({
          mode: "version",
          documentId: f.documentId,
          fileName: "d.pdf",
          contentType: "application/pdf",
          size: 10,
        }),
        f.fileId,
      ),
  ],
  ["documentLink", (ctx, f) => documentLink(db(), ctx, { versionId: f.versionId, disposition: "inline" })],
  [
    "updateDocument",
    (ctx, f) =>
      updateDocument(
        db(),
        ctx,
        documentUpdateInput.parse({
          documentId: f.documentId,
          expectedVersion: 1,
          categoryId: ownCategoryA,
          title: "X",
        }),
      ),
  ],
  ["deleteDocument", (ctx, f) => deleteDocument(db(), ctx, { documentId: f.documentId, reason: "x" })],
  [
    "requestDocumentFromEmployee: foreign employee",
    (ctx, f) =>
      requestDocumentFromEmployee(db(), ctx, {
        employeeId: f.employeeId,
        categoryId: ownCategoryA,
        title: "X",
        requestNote: null,
      }),
  ],
  [
    "requestDocumentFromEmployee: foreign category",
    (ctx, f) =>
      requestDocumentFromEmployee(db(), ctx, {
        employeeId: ownEmployeeA,
        categoryId: f.categoryId,
        title: "X",
        requestNote: null,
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
      const employee = await tx.employee.findUniqueOrThrow({ where: { id: foreign.employeeId } });
      expect(employee.version).toBe(1);
      expect(employee.photoFileId).toBeNull();
      const event = await tx.employeeEvent.findUniqueOrThrow({ where: { id: foreign.eventId } });
      expect(event.status).not.toBe("withdrawn");
      const doc = await tx.document.findUniqueOrThrow({ where: { id: foreign.documentId } });
      expect(doc.deletedAt).toBeNull();
      expect(doc.title).toBe("Degree");
      const category = await tx.documentCategory.findUniqueOrThrow({ where: { id: foreign.categoryId } });
      expect(category.active).toBe(true);
      expect(category.nameEn).not.toBe("Hijacked");
      const batch = await tx.importBatch.findUniqueOrThrow({ where: { id: foreign.batchId } });
      expect(batch.status).toBe("validated");
      expect(await tx.employeeIdentity.count({ where: { employeeId: foreign.employeeId, retiredAt: null } })).toBe(1);
      expect(await tx.emergencyContact.count({ where: { employeeId: foreign.employeeId } })).toBe(1);
      expect(await tx.dependant.count({ where: { employeeId: foreign.employeeId } })).toBe(1);
    });
  });

  it("lists never include another tenant's rows", async () => {
    const members = await listMembers(db(), ctxA);
    expect(members.map((m) => m.membershipId)).not.toContain(foreign.membershipId);
    expect((await listCompanies(db(), ctxA)).map((c) => c.id)).not.toContain(foreign.companyId);
    const employees = await listEmployees(db(), ctxA, {
      q: null,
      companyId: null,
      branchId: null,
      departmentId: null,
      status: null,
      page: 1,
    });
    expect(employees.items.map((e) => e.id)).not.toContain(foreign.employeeId);
    expect((await listDocumentCategories(db(), ctxA)).map((c) => c.id)).not.toContain(foreign.categoryId);
    const log = await listAuditLog(db(), ctxA, { page: 1 });
    expect(log.items.every((e) => e.entityId !== foreign.instanceId)).toBe(true);
  });
});
