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
import {
  disburseLoan,
  getLoan,
  listLoans,
  requestLoan,
  requestLoanChange,
  withdrawLoan,
} from "@/server/dal/loans/loans";
import { createLoanType, listLoanTypes, updateLoanType } from "@/server/dal/loans/types";
import { requestAdjustment } from "@/server/dal/payroll/adjustments";
import { createInput, listInputs } from "@/server/dal/payroll/inputs";
import {
  createRun,
  getRun,
  getRunEmployee,
  listRuns,
  lockRun,
  overrideRunEmployee,
  paymentExport,
  requestCalculation,
  reverseRun,
  submitRun,
  withdrawRun,
} from "@/server/dal/payroll/runs";
import { getEmployeePay, setSalary, setSiMembership } from "@/server/dal/payroll/salary";
import {
  addSiRate,
  endSiRate,
  getSiScheme,
  listComponents,
  listStructures,
  updateComponent,
  updateStructure,
} from "@/server/dal/payroll/setup";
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
  instanceAttachmentLink,
} from "@/server/dal/workflow";
import { listAuditLog } from "@/server/dal/audit-log";
import "@/server/dal/subjects";
import { attendanceBoard, employeeDays, recalculateRange } from "@/server/dal/attendance/days";
import { employeeOvertime, listOvertime, requestOvertime, submitOvertime } from "@/server/dal/attendance/overtime";
import { addManualPunch, reviewPunch, voidPunch } from "@/server/dal/attendance/punches";
import {
  adjustLeaveBalance,
  leaveBalances,
  leaveLedger,
  projectedBalance,
  validateOpeningImport,
} from "@/server/dal/leave/balances";
import {
  addLeavePolicyVersion,
  assignLeavePolicy,
  createLeavePolicy,
  deleteLeavePolicyVersion,
  endLeavePolicyAssignment,
  getLeavePolicy,
  listLeavePolicies,
  policyTargetOptions,
} from "@/server/dal/leave/policies";
import {
  changeStartedLeave,
  requestLeaveCancellation,
  submitLeaveRequest,
  withdrawLeaveRequest,
} from "@/server/dal/leave/requests";
import {
  createLeaveType,
  getLeaveType,
  leaveCompanyOptions,
  listLeaveTypes,
  updateLeaveType,
} from "@/server/dal/leave/types";
import {
  delegateOptions,
  employeeLeaveRequests,
  getLeaveRequest,
  leaveCalendar,
  listLeaveRequests,
  requestableTypes,
} from "@/server/dal/leave/views";
import {
  addAttendanceBranch,
  assignSchedule,
  deleteOverride,
  employeeSchedule,
  endAssignment,
  removeAttendanceBranch,
  scheduleGrid,
  setOverride,
  withdrawAssignment,
} from "@/server/dal/attendance/schedules";
import {
  addShiftVersion,
  createShift,
  deleteShiftVersion,
  getShift,
  listRotations,
  listShifts,
  saveRotation,
  updateShift,
} from "@/server/dal/attendance/shifts";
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
import { activateRuleSet, addRuleVersion, copyRuleSet, listRuleSets } from "@/server/dal/settlements/rules";
import { allDelegations, createDelegation, delegationMembers, revokeDelegation } from "@/server/dal/delegations";
import {
  getDefinition,
  listDefinitions,
  saveDesignedDefinition,
  setDefinitionActive,
} from "@/server/dal/workflow-designer";
import {
  acknowledgeAnnouncement,
  deleteAnnouncement,
  getAnnouncement,
  listAnnouncements,
  myAnnouncements,
} from "@/server/dal/engagement/announcements";
import {
  createHrRequestType,
  fulfilHrRequest,
  getHrRequest,
  getHrRequestType,
  hrResponseLink,
  listHrRequestTypes,
  listHrRequests,
  requestResponseUpload,
  updateHrRequestType,
  withdrawHrRequest,
} from "@/server/dal/engagement/hr-requests";
import { withdrawProfileChange } from "@/server/dal/engagement/profile-changes";
import {
  addManualLine,
  createSettlement,
  getSettlement,
  liabilityReport,
  listLeavers,
  listSettlements,
  lockSettlement,
  markSettlementPaid,
  overrideLine,
  provisionPreview,
  recalculateSettlement,
  removeManualLine,
  reverseSettlement,
  statementLink,
  submitSettlement,
  withdrawSettlement,
} from "@/server/dal/settlements/settlements";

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
  // Phase 9: shifts, schedules and attendance.
  shiftId: string;
  shiftVersionId: string;
  rotationId: string;
  scheduleAssignmentId: string;
  overrideId: string;
  attendanceBranchId: string;
  attendanceEventId: string;
  overtimeId: string;
  // Phase 10: leave.
  leaveTypeId: string;
  leavePolicyId: string;
  leavePolicyVersionId: string;
  leaveAssignmentId: string;
  leaveRequestId: string;
  // Phase 11: payroll and loans.
  componentId: string;
  structureId: string;
  siSchemeId: string;
  siRateId: string;
  runId: string;
  loanTypeId: string;
  loanId: string;
  // Phase 12: final settlement.
  ruleSetId: string;
  settlementId: string;
  settlementLineId: string;
  // Phase 13: HR requests, announcements and profile change requests.
  hrRequestTypeId: string;
  hrRequestId: string;
  announcementId: string;
  profileChangeId: string;
  // Phase 14: a delegation.
  delegationId: string;
};

/** Tenant A's own company and department, for operations that mix in one foreign ID. */
let ownCompanyA: string;
let ownDepartmentA: string;
let ownCalendarA: string;
/** Tenant A's own branch, employee and document category, for the same reason. */
let ownBranchA: string;
let ownEmployeeA: string;
let ownCategoryA: string;
/** Tenant A's own shift (Phase 9). */
let ownShiftA: string;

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

  // Tenant B's shifts and attendance (Phase 9): a shift with a coming version, a rotation, the
  // employee's schedule, a one-day change, an extra branch, a manual punch and asked-for overtime.
  const SHIFT_DEF = {
    segments: [{ start: "08:00", end: "17:00" }],
    breaks: [{ minutes: 60, paid: false, start: null }],
    graceLateMin: null,
    graceEarlyMin: null,
    graceMode: null,
    minOvertimeMin: null,
    earlyCheckinCounts: null,
  };
  const { id: shiftId } = await createShift(db(), ctxB, {
    companyId,
    code: "DAY",
    nameAr: "نهاري",
    nameEn: "Day",
    type: "fixed",
    effectiveFrom: addDays(today(), -30),
    ...SHIFT_DEF,
  });
  const { id: shiftVersionId } = await addShiftVersion(db(), ctxB, {
    shiftId,
    effectiveFrom: addDays(today(), 60),
    ...SHIFT_DEF,
  });
  const { id: rotationId } = await saveRotation(db(), ctxB, {
    companyId,
    code: "ROT",
    nameAr: "تناوب",
    nameEn: "Rotation",
    days: [shiftId, null],
    active: true,
  });
  await assignSchedule(db(), ctxB, {
    target: "employees",
    employeeIds: [employeeId],
    branchId: null,
    departmentId: null,
    companyId,
    layer: "base",
    effectiveFrom: addDays(today(), -30),
    lastDay: null,
    kind: "fixed_shift",
    shiftId,
    weekly: null,
    rotationId: null,
    rotationAnchorDate: null,
    label: null,
  });
  await setOverride(db(), ctxB, { employeeId, date: addDays(today(), 5), shiftId: null, reason: "Swap" });
  const { branchId: branch2 } = await saveBranch(db(), ctxB, {
    companyId,
    code: "BR2",
    nameAr: "فرع",
    nameEn: "Branch 2",
    timezone: null,
    address: NO_ADDRESS,
    workCalendarId: null,
  });
  await addAttendanceBranch(db(), ctxB, { employeeId, branchId: branch2 });
  const { id: attendanceEventId } = await addManualPunch(db(), ctxB, {
    employeeId,
    workDate: addDays(today(), -1),
    type: "check_in",
    time: "08:00",
    nextDay: false,
    note: "Missed",
  });
  const { overtimeId } = await requestOvertime(db(), ctxB, {
    employeeId,
    workDate: addDays(today(), 7),
    minutes: 60,
    reason: "Stock count",
  });
  const { scheduleAssignmentId, overrideId, attendanceBranchId } = await withTenant(
    db(),
    { tenantId: B.tenantId, userId: B.owner.id },
    async (tx) => ({
      scheduleAssignmentId: (await tx.scheduleAssignment.findFirstOrThrow({ where: { employeeId } })).id,
      overrideId: (await tx.scheduleOverride.findFirstOrThrow({ where: { employeeId } })).id,
      attendanceBranchId: (await tx.attendanceBranch.findFirstOrThrow({ where: { employeeId } })).id,
    }),
  );
  // Tenant B's leave (Phase 10): the preset annual type, a policy with a coming version and an
  // assignment, a balance and a pending request.
  const types = await listLeaveTypes(db(), ctxB, { companyId });
  const leaveTypeId = types.find((t) => t.code === "ANNUAL")!.id;
  const { id: leavePolicyId } = await createLeavePolicy(db(), ctxB, {
    companyId,
    leaveTypeId,
    code: "EXTRA",
    nameAr: "سياسة",
    nameEn: "Extra",
    effectiveFrom: today(),
    accrualMethod: "monthly",
    steps: [{ afterYears: 0, days: 25 }],
    carryForwardCap: null,
    carryExpiryMonths: null,
    excessAction: "expire",
    encashmentAllowed: true,
  });
  const { id: leavePolicyVersionId } = await addLeavePolicyVersion(db(), ctxB, {
    policyId: leavePolicyId,
    effectiveFrom: addDays(today(), 90),
    accrualMethod: "monthly",
    steps: [{ afterYears: 0, days: 26 }],
    carryForwardCap: null,
    carryExpiryMonths: null,
    excessAction: "expire",
    encashmentAllowed: true,
  });
  const { id: leaveAssignmentId } = await assignLeavePolicy(db(), ctxB, {
    policyId: leavePolicyId,
    targetType: "employee",
    targetId: employeeId,
    priority: 0,
    effectiveFrom: addDays(today(), 30),
    effectiveTo: null,
  });
  await adjustLeaveBalance(db(), ctxB, { employeeId, leaveTypeId, amount: 10, date: null, note: "Opening" });
  const { requestId: leaveRequestId } = await submitLeaveRequest(db(), ctxB, {
    employeeId,
    leaveTypeId,
    startDate: addDays(today(), 20),
    // A whole week, so it has working days whatever today is (two days can fall on the weekend).
    endDate: addDays(today(), 26),
    startHalf: false,
    endHalf: false,
    hours: null,
    reason: null,
    contact: null,
    delegateEmployeeId: null,
    attachmentFileId: null,
  });

  // Tenant B's payroll (Phase 11): the preset components, structure and social insurance, a
  // salary, a draft run, a loan type and a pending loan.
  const componentsB = await listComponents(db(), ctxB, companyId);
  const basicB = componentsB.find((c) => c.code === "BASIC")!;
  const structureId = (await listStructures(db(), ctxB, companyId)).find((x) => x.code === "STANDARD")!.id;
  const schemeB = (await getSiScheme(db(), ctxB, companyId))!;
  const siRateId = schemeB.rates[0]!.id;
  await setSalary(db(), ctxB, {
    employeeId,
    effectiveFrom: addDays(today(), -30),
    structureId,
    reason: "Contract",
    lines: [{ componentId: basicB.id, amount: "10000" }],
  } as never);
  const { id: runId } = await createRun(db(), ctxB, {
    companyId,
    period: today().slice(0, 7),
    type: "regular",
    note: null,
  });
  const { id: payLoanTypeId } = await createLoanType(db(), ctxB, {
    companyId,
    code: "PERSONAL",
    kind: "loan",
    nameAr: "قرض",
    nameEn: "Personal",
    maxAmount: null,
    maxSalaryMultiple: null,
    maxInstallments: 12,
    minServiceMonths: 0,
    maxConcurrent: 1,
    capPolicy: "block",
  } as never);
  const { loanId } = await requestLoan(db(), ctxB, {
    employeeId,
    loanTypeId: payLoanTypeId,
    principal: "1000",
    installmentCount: 2,
    firstPeriod: today().slice(0, 7),
    reason: null,
    consentFileId: null,
  } as never);

  // Tenant B's final settlement (Phase 12), written directly with one line: the preset rules.
  const settled = await withTenant(db(), { tenantId: B.tenantId, userId: B.owner.id }, async (tx) => {
    const period = await tx.employmentPeriod.findFirstOrThrow({ where: { tenantId: B.tenantId, employeeId } });
    const set = await tx.eosRuleSet.findFirstOrThrow({
      where: { tenantId: B.tenantId, companyId },
      include: { versions: true },
    });
    const settlement = await tx.finalSettlement.create({
      data: {
        tenantId: B.tenantId,
        companyId,
        employeeId,
        periodId: period.id,
        ruleSetVersionId: set.versions[0]!.id,
        serviceYears: "1",
        serviceY: 1,
        serviceM: 0,
        serviceD: 0,
        eosWage: "12500",
        exitSnapshot: {},
        total: "6250",
        calculatedAt: new Date(),
      },
    });
    const line = await tx.settlementLine.create({
      data: {
        tenantId: B.tenantId,
        settlementId: settlement.id,
        kind: "eos",
        position: 1,
        calculatedAmount: "6250",
        amount: "6250",
        inputs: {},
      },
    });
    return { ruleSetId: set.id, settlementId: settlement.id, settlementLineId: line.id };
  });

  // Tenant B's HR request (on a preset type), announcement and profile change (Phase 13).
  const engaged = await withTenant(db(), { tenantId: B.tenantId, userId: B.owner.id }, async (tx) => {
    const type = await tx.hrRequestType.findFirstOrThrow({
      where: { tenantId: B.tenantId, companyId, code: "general_request" },
    });
    const membership = await tx.tenantMembership.findFirstOrThrow({ where: { tenantId: B.tenantId } });
    const request = await tx.hrRequest.create({
      data: {
        tenantId: B.tenantId,
        companyId,
        employeeId,
        typeId: type.id,
        payload: { details: "B" },
        status: "approved",
        requestedBy: membership.id,
      },
    });
    const announcement = await tx.announcement.create({
      data: {
        tenantId: B.tenantId,
        titleAr: "ب",
        titleEn: "B",
        bodyAr: "ب",
        bodyEn: "B",
        audience: { kind: "tenant" },
        publishAt: new Date(Date.now() - 60_000),
        requiresAck: true,
        createdBy: B.owner.id,
      },
    });
    const change = await tx.employeeEvent.create({
      data: {
        tenantId: B.tenantId,
        employeeId,
        type: "profile_change",
        effectiveDate: new Date(`${today()}T00:00:00Z`),
        payload: { section: "contact", mobile: null, personalEmail: null, address: {}, maritalStatus: null },
        status: "pending",
        requestedBy: membership.id,
      },
    });
    return {
      hrRequestTypeId: type.id,
      hrRequestId: request.id,
      announcementId: announcement.id,
      profileChangeId: change.id,
    };
  });

  // Tenant B's delegation (Phase 14).
  const delegationB = await withTenant(db(), { tenantId: B.tenantId, userId: B.owner.id }, async (tx) => {
    const ownerMembership = await tx.tenantMembership.findFirstOrThrow({
      where: { tenantId: B.tenantId, userId: B.owner.id },
    });
    return tx.delegation.create({
      data: {
        tenantId: B.tenantId,
        fromMembershipId: ownerMembership.id,
        toMembershipId: memberB.membershipId,
        startDate: new Date(`${addDays(today(), 1)}T00:00:00Z`),
        endDate: new Date(`${addDays(today(), 5)}T00:00:00Z`),
        createdBy: ownerMembership.id,
      },
    });
  });

  ownShiftA = (
    await createShift(db(), ctxA, {
      companyId: ownCompanyA,
      code: "DAY",
      nameAr: "نهاري",
      nameEn: "Day",
      type: "fixed",
      effectiveFrom: addDays(today(), -30),
      ...SHIFT_DEF,
    })
  ).id;

  foreign = {
    componentId: basicB.id,
    structureId,
    siSchemeId: schemeB.id,
    siRateId,
    runId,
    loanTypeId: payLoanTypeId,
    loanId,
    ...settled,
    ...engaged,
    delegationId: delegationB.id,
    leaveTypeId,
    leavePolicyId,
    leavePolicyVersionId,
    leaveAssignmentId,
    leaveRequestId,
    shiftId,
    shiftVersionId,
    rotationId,
    scheduleAssignmentId,
    overrideId,
    attendanceBranchId,
    attendanceEventId,
    overtimeId,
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
  // Phase 9: shifts, schedules and attendance.
  ["getShift", (ctx, f) => getShift(db(), ctx, f.shiftId)],
  [
    "updateShift",
    (ctx, f) => updateShift(db(), ctx, { shiftId: f.shiftId, nameAr: "س", nameEn: "Hijacked", active: false }),
  ],
  [
    "createShift: foreign company",
    (ctx, f) =>
      createShift(db(), ctx, {
        companyId: f.companyId,
        code: "X",
        nameAr: "س",
        nameEn: "X",
        type: "fixed",
        effectiveFrom: addDays(today(), 1),
        segments: [{ start: "08:00", end: "17:00" }],
        breaks: [],
        graceLateMin: null,
        graceEarlyMin: null,
        graceMode: null,
        minOvertimeMin: null,
        earlyCheckinCounts: null,
      }),
  ],
  [
    "addShiftVersion",
    (ctx, f) =>
      addShiftVersion(db(), ctx, {
        shiftId: f.shiftId,
        effectiveFrom: addDays(today(), 90),
        segments: [{ start: "09:00", end: "18:00" }],
        breaks: [],
        graceLateMin: null,
        graceEarlyMin: null,
        graceMode: null,
        minOvertimeMin: null,
        earlyCheckinCounts: null,
      }),
  ],
  ["deleteShiftVersion", (ctx, f) => deleteShiftVersion(db(), ctx, f.shiftVersionId)],
  [
    "saveRotation: foreign rotation",
    (ctx, f) =>
      saveRotation(db(), ctx, {
        rotationId: f.rotationId,
        companyId: ownCompanyA,
        code: "ROT",
        nameAr: "س",
        nameEn: "Hijacked",
        days: [ownShiftA],
        active: true,
      }),
  ],
  [
    "saveRotation: foreign company",
    (ctx, f) =>
      saveRotation(db(), ctx, {
        companyId: f.companyId,
        code: "ROT2",
        nameAr: "س",
        nameEn: "X",
        days: [f.shiftId],
        active: true,
      }),
  ],
  [
    "assignSchedule: foreign employee",
    (ctx, f) =>
      assignSchedule(db(), ctx, {
        target: "employees",
        employeeIds: [f.employeeId],
        branchId: null,
        departmentId: null,
        companyId: ownCompanyA,
        layer: "base",
        effectiveFrom: today(),
        lastDay: null,
        kind: "fixed_shift",
        shiftId: ownShiftA,
        weekly: null,
        rotationId: null,
        rotationAnchorDate: null,
        label: null,
      }),
  ],
  [
    "assignSchedule: foreign branch",
    (ctx, f) =>
      assignSchedule(db(), ctx, {
        target: "branch",
        employeeIds: [],
        branchId: f.branchId,
        departmentId: null,
        companyId: ownCompanyA,
        layer: "base",
        effectiveFrom: today(),
        lastDay: null,
        kind: "fixed_shift",
        shiftId: ownShiftA,
        weekly: null,
        rotationId: null,
        rotationAnchorDate: null,
        label: null,
      }),
  ],
  ["endAssignment", (ctx, f) => endAssignment(db(), ctx, { assignmentId: f.scheduleAssignmentId, lastDay: today() })],
  ["withdrawAssignment", (ctx, f) => withdrawAssignment(db(), ctx, f.scheduleAssignmentId)],
  [
    "setOverride: foreign employee",
    (ctx, f) => setOverride(db(), ctx, { employeeId: f.employeeId, date: today(), shiftId: null, reason: "x" }),
  ],
  ["deleteOverride", (ctx, f) => deleteOverride(db(), ctx, f.overrideId)],
  [
    "addAttendanceBranch: foreign employee",
    (ctx, f) => addAttendanceBranch(db(), ctx, { employeeId: f.employeeId, branchId: ownBranchA }),
  ],
  [
    "addAttendanceBranch: foreign branch",
    (ctx, f) => addAttendanceBranch(db(), ctx, { employeeId: ownEmployeeA, branchId: f.branchId }),
  ],
  ["removeAttendanceBranch", (ctx, f) => removeAttendanceBranch(db(), ctx, f.attendanceBranchId)],
  ["employeeSchedule", (ctx, f) => employeeSchedule(db(), ctx, f.employeeId, { from: today(), to: today() })],
  ["employeeDays", (ctx, f) => employeeDays(db(), ctx, f.employeeId, { from: today(), to: today() })],
  [
    "recalculateRange",
    (ctx, f) => recalculateRange(db(), ctx, { employeeId: f.employeeId, from: today(), to: today() }),
  ],
  [
    "addManualPunch: foreign employee",
    (ctx, f) =>
      addManualPunch(db(), ctx, {
        employeeId: f.employeeId,
        workDate: addDays(today(), -1),
        type: "check_out",
        time: "17:00",
        nextDay: false,
        note: "x",
      }),
  ],
  ["voidPunch", (ctx, f) => voidPunch(db(), ctx, { eventId: f.attendanceEventId, reason: "x" })],
  [
    "reviewPunch",
    (ctx, f) => reviewPunch(db(), ctx, { eventId: f.attendanceEventId, decision: "reject", reason: "x" }),
  ],
  ["employeeOvertime", (ctx, f) => employeeOvertime(db(), ctx, f.employeeId, { from: today(), to: today() })],
  [
    "requestOvertime: foreign employee",
    (ctx, f) =>
      requestOvertime(db(), ctx, { employeeId: f.employeeId, workDate: addDays(today(), 8), minutes: 60, reason: "x" }),
  ],
  ["submitOvertime", (ctx, f) => submitOvertime(db(), ctx, { overtimeId: f.overtimeId, reason: null })],
  // Phase 10: leave.
  ["getLeaveType", (ctx, f) => getLeaveType(db(), ctx, f.leaveTypeId)],
  [
    "updateLeaveType",
    (ctx, f) =>
      updateLeaveType(db(), ctx, {
        leaveTypeId: f.leaveTypeId,
        active: false,
        nameAr: "س",
        nameEn: "Hijacked",
        unit: "half_day",
        counting: "working_days",
        paidPercent: 100,
        tiers: [],
        tierYearBasis: null,
        usesBalance: true,
        requiresAttachment: false,
        allowAdvance: true,
        maxPerRequest: null,
        maxPerYear: null,
        minServiceMonths: null,
        gender: null,
        oncePerEmployment: false,
      }),
  ],
  [
    "createLeaveType: foreign company",
    (ctx, f) =>
      createLeaveType(db(), ctx, {
        companyId: f.companyId,
        code: "X",
        category: "custom",
        nameAr: "س",
        nameEn: "X",
        unit: "day",
        counting: "working_days",
        paidPercent: 100,
        tiers: [],
        tierYearBasis: null,
        usesBalance: false,
        requiresAttachment: false,
        allowAdvance: true,
        maxPerRequest: null,
        maxPerYear: null,
        minServiceMonths: null,
        gender: null,
        oncePerEmployment: false,
      }),
  ],
  ["getLeavePolicy", (ctx, f) => getLeavePolicy(db(), ctx, f.leavePolicyId)],
  [
    "addLeavePolicyVersion",
    (ctx, f) =>
      addLeavePolicyVersion(db(), ctx, {
        policyId: f.leavePolicyId,
        effectiveFrom: addDays(today(), 120),
        accrualMethod: "none",
        steps: [{ afterYears: 0, days: 0 }],
        carryForwardCap: null,
        carryExpiryMonths: null,
        excessAction: "expire",
        encashmentAllowed: true,
      }),
  ],
  ["deleteLeavePolicyVersion", (ctx, f) => deleteLeavePolicyVersion(db(), ctx, f.leavePolicyVersionId)],
  [
    "assignLeavePolicy: foreign policy",
    (ctx, f) =>
      assignLeavePolicy(db(), ctx, {
        policyId: f.leavePolicyId,
        targetType: "company",
        targetId: null,
        priority: 5,
        effectiveFrom: today(),
        effectiveTo: null,
      }),
  ],
  ["endLeavePolicyAssignment", (ctx, f) => endLeavePolicyAssignment(db(), ctx, f.leaveAssignmentId)],
  [
    "submitLeaveRequest: foreign employee",
    (ctx, f) =>
      submitLeaveRequest(db(), ctx, {
        employeeId: f.employeeId,
        leaveTypeId: f.leaveTypeId,
        startDate: addDays(today(), 40),
        endDate: addDays(today(), 40),
        startHalf: false,
        endHalf: false,
        hours: null,
        reason: null,
        contact: null,
        delegateEmployeeId: null,
        attachmentFileId: null,
      }),
  ],
  ["getLeaveRequest", (ctx, f) => getLeaveRequest(db(), ctx, f.leaveRequestId)],
  ["policyTargetOptions", (ctx, f) => policyTargetOptions(db(), ctx, f.leavePolicyId)],
  ["delegateOptions", (ctx, f) => delegateOptions(db(), ctx, f.employeeId)],
  ["requestableTypes", (ctx, f) => requestableTypes(db(), ctx, f.employeeId)],
  ["withdrawLeaveRequest", (ctx, f) => withdrawLeaveRequest(db(), ctx, f.leaveRequestId)],
  [
    "requestLeaveCancellation",
    (ctx, f) => requestLeaveCancellation(db(), ctx, { requestId: f.leaveRequestId, reason: "x" }),
  ],
  [
    "changeStartedLeave",
    (ctx, f) => changeStartedLeave(db(), ctx, { requestId: f.leaveRequestId, lastDay: null, reason: "x" }),
  ],
  ["leaveBalances", (ctx, f) => leaveBalances(db(), ctx, f.employeeId)],
  ["leaveLedger", (ctx, f) => leaveLedger(db(), ctx, { employeeId: f.employeeId, leaveTypeId: f.leaveTypeId })],
  [
    "projectedBalance",
    (ctx, f) => projectedBalance(db(), ctx, { employeeId: f.employeeId, leaveTypeId: f.leaveTypeId, date: today() }),
  ],
  [
    "adjustLeaveBalance",
    (ctx, f) =>
      adjustLeaveBalance(db(), ctx, {
        employeeId: f.employeeId,
        leaveTypeId: f.leaveTypeId,
        amount: 99,
        date: null,
        note: "x",
      }),
  ],
  ["employeeLeaveRequests", (ctx, f) => employeeLeaveRequests(db(), ctx, f.employeeId)],
  [
    "validateOpeningImport: foreign company",
    (ctx, f) => validateOpeningImport(db(), ctx, { companyId: f.companyId, fileId: f.fileId, asOf: today() }),
  ],
  [
    "instanceAttachmentLink",
    (ctx, f) => instanceAttachmentLink(db(), ctx, { instanceId: f.instanceId, disposition: "inline" }),
  ],
  // Phase 11: payroll and loans.
  ["listComponents: foreign company", (ctx, f) => listComponents(db(), ctx, f.companyId)],
  ["listStructures: foreign company", (ctx, f) => listStructures(db(), ctx, f.companyId)],
  ["getSiScheme: foreign company", (ctx, f) => getSiScheme(db(), ctx, f.companyId)],
  [
    "updateComponent",
    (ctx, f) =>
      updateComponent(db(), ctx, {
        componentId: f.componentId,
        expectedVersion: 1,
        nameAr: "س",
        nameEn: "Hijacked",
        nature: "fixed",
        inBasic: true,
        inFixedGross: true,
        inContributory: true,
        inEos: true,
        inEncashment: true,
        inLoanCap: true,
        prorate: true,
        payslipOrder: 1,
        active: false,
      } as never),
  ],
  [
    "updateStructure",
    (ctx, f) =>
      updateStructure(db(), ctx, {
        structureId: f.structureId,
        expectedVersion: 1,
        nameAr: "س",
        nameEn: "Hijacked",
        active: false,
        lines: [{ componentId: f.componentId, calc: "amount", percent: null, ofComponentId: null }],
      } as never),
  ],
  [
    "addSiRate: foreign scheme",
    (ctx, f) =>
      addSiRate(db(), ctx, {
        schemeId: f.siSchemeId,
        branchCode: "x",
        nationalityGroup: "any",
        cohortFrom: null,
        cohortTo: null,
        employeeRate: "1",
        employerRate: "1",
        effectiveFrom: today(),
      } as never),
  ],
  ["endSiRate", (ctx, f) => endSiRate(db(), ctx, { rateId: f.siRateId, effectiveTo: today() })],
  ["getEmployeePay", (ctx, f) => getEmployeePay(db(), ctx, f.employeeId)],
  [
    "setSalary: foreign employee",
    (ctx, f) =>
      setSalary(db(), ctx, {
        employeeId: f.employeeId,
        effectiveFrom: addDays(today(), 1),
        structureId: null,
        reason: "x",
        lines: [{ componentId: f.componentId, amount: "1" }],
      } as never),
  ],
  [
    "setSiMembership: foreign employee",
    (ctx, f) => setSiMembership(db(), ctx, { employeeId: f.employeeId, siRegisteredOn: null, siExempt: true }),
  ],
  [
    "createRun: foreign company",
    (ctx, f) =>
      createRun(db(), ctx, { companyId: f.companyId, period: today().slice(0, 7), type: "off_cycle", note: null }),
  ],
  ["getRun", (ctx, f) => getRun(db(), ctx, f.runId)],
  ["getRunEmployee", (ctx, f) => getRunEmployee(db(), ctx, f.runId, f.employeeId)],
  ["requestCalculation", (ctx, f) => requestCalculation(db(), ctx, f.runId)],
  ["submitRun", (ctx, f) => submitRun(db(), ctx, f.runId)],
  ["withdrawRun", (ctx, f) => withdrawRun(db(), ctx, f.runId)],
  ["lockRun", (ctx, f) => lockRun(db(), ctx, f.runId)],
  ["reverseRun", (ctx, f) => reverseRun(db(), ctx, { runId: f.runId, reason: "x" })],
  [
    "overrideRunEmployee",
    (ctx, f) => overrideRunEmployee(db(), ctx, { runId: f.runId, employeeId: f.employeeId, reason: "x" }),
  ],
  ["paymentExport", (ctx, f) => paymentExport(db(), ctx, f.runId)],
  [
    "createInput: foreign company",
    (ctx, f) =>
      createInput(db(), ctx, {
        companyId: f.companyId,
        period: today().slice(0, 7),
        employeeId: f.employeeId,
        componentId: f.componentId,
        amount: "1",
        note: null,
        runId: null,
      } as never),
  ],
  [
    "requestAdjustment: foreign employee",
    (ctx, f) =>
      requestAdjustment(db(), ctx, {
        employeeId: f.employeeId,
        componentId: f.componentId,
        period: today().slice(0, 7),
        amount: "1",
        reason: "x",
        originRunId: null,
      } as never),
  ],
  [
    "updateLoanType",
    (ctx, f) =>
      updateLoanType(db(), ctx, {
        loanTypeId: f.loanTypeId,
        expectedVersion: 1,
        active: false,
        nameAr: "س",
        nameEn: "Hijacked",
        maxAmount: null,
        maxSalaryMultiple: null,
        maxInstallments: 1,
        minServiceMonths: 0,
        maxConcurrent: 1,
        capPolicy: "block",
      } as never),
  ],
  [
    "requestLoan: foreign employee",
    (ctx, f) =>
      requestLoan(db(), ctx, {
        employeeId: f.employeeId,
        loanTypeId: f.loanTypeId,
        principal: "100",
        installmentCount: 1,
        firstPeriod: today().slice(0, 7),
        reason: null,
        consentFileId: null,
      } as never),
  ],
  ["getLoan", (ctx, f) => getLoan(db(), ctx, f.loanId)],
  ["withdrawLoan", (ctx, f) => withdrawLoan(db(), ctx, f.loanId)],
  ["disburseLoan", (ctx, f) => disburseLoan(db(), ctx, { loanId: f.loanId, reference: null })],
  [
    "requestLoanChange",
    (ctx, f) =>
      requestLoanChange(db(), ctx, { loanId: f.loanId, kind: "settle", reason: "x", reference: null } as never),
  ],
  // Phase 12: final settlement.
  [
    "createSettlement: foreign employee",
    (ctx, f) => createSettlement(db(), ctx, { employeeId: f.employeeId, art87: false, art87Reason: null }),
  ],
  ["getSettlement", (ctx, f) => getSettlement(db(), ctx, f.settlementId)],
  [
    "recalculateSettlement",
    (ctx, f) => recalculateSettlement(db(), ctx, { settlementId: f.settlementId, art87: false, art87Reason: null }),
  ],
  [
    "overrideLine",
    (ctx, f) =>
      overrideLine(db(), ctx, { settlementId: f.settlementId, lineId: f.settlementLineId, amount: 1, reason: "x" }),
  ],
  [
    "addManualLine",
    (ctx, f) =>
      addManualLine(db(), ctx, { settlementId: f.settlementId, kind: "manual_earning", description: "x", amount: 1 }),
  ],
  [
    "removeManualLine",
    (ctx, f) => removeManualLine(db(), ctx, { settlementId: f.settlementId, lineId: f.settlementLineId }),
  ],
  ["submitSettlement", (ctx, f) => submitSettlement(db(), ctx, f.settlementId)],
  ["withdrawSettlement", (ctx, f) => withdrawSettlement(db(), ctx, f.settlementId)],
  ["lockSettlement", (ctx, f) => lockSettlement(db(), ctx, f.settlementId)],
  [
    "markSettlementPaid",
    (ctx, f) => markSettlementPaid(db(), ctx, { settlementId: f.settlementId, paidOn: today(), reference: null }),
  ],
  ["reverseSettlement", (ctx, f) => reverseSettlement(db(), ctx, { settlementId: f.settlementId, reason: "x" })],
  ["statementLink", (ctx, f) => statementLink(db(), ctx, f.settlementId)],
  ["provisionPreview: foreign employee", (ctx, f) => provisionPreview(db(), ctx, f.employeeId)],
  ["listRuleSets: foreign company", (ctx, f) => listRuleSets(db(), ctx, f.companyId)],
  ["copyRuleSet", (ctx, f) => copyRuleSet(db(), ctx, { ruleSetId: f.ruleSetId, nameAr: "نسخة", nameEn: "Copy" })],
  ["activateRuleSet", (ctx, f) => activateRuleSet(db(), ctx, { ruleSetId: f.ruleSetId })],
  [
    "addRuleVersion",
    (ctx, f) => addRuleVersion(db(), ctx, { ruleSetId: f.ruleSetId, effectiveFrom: today() } as never),
  ],
  // Phase 13: HR requests, announcements, profile changes.
  ["getHrRequest", (ctx, f) => getHrRequest(db(), ctx, f.hrRequestId)],
  ["withdrawHrRequest", (ctx, f) => withdrawHrRequest(db(), ctx, f.hrRequestId)],
  ["fulfilHrRequest", (ctx, f) => fulfilHrRequest(db(), ctx, { requestId: f.hrRequestId, fileId: null, note: "x" })],
  [
    "requestResponseUpload",
    (ctx, f) =>
      requestResponseUpload(db(), ctx, {
        requestId: f.hrRequestId,
        fileName: "x.pdf",
        contentType: "application/pdf",
        size: 10,
      }),
  ],
  ["hrResponseLink", (ctx, f) => hrResponseLink(db(), ctx, { requestId: f.hrRequestId, disposition: "inline" })],
  ["getHrRequestType", (ctx, f) => getHrRequestType(db(), ctx, f.hrRequestTypeId)],
  [
    "updateHrRequestType",
    (ctx, f) =>
      updateHrRequestType(db(), ctx, {
        typeId: f.hrRequestTypeId,
        nameAr: "س",
        nameEn: "X",
        descriptionAr: null,
        descriptionEn: null,
        requiresResponseFile: false,
        formSchema: { fields: [] },
        active: false,
      }),
  ],
  [
    "createHrRequestType: foreign company",
    (ctx, f) =>
      createHrRequestType(db(), ctx, {
        companyId: f.companyId,
        code: "x_type",
        nameAr: "س",
        nameEn: "X",
        descriptionAr: null,
        descriptionEn: null,
        requiresResponseFile: false,
        formSchema: { fields: [] },
      }),
  ],
  ["getAnnouncement", (ctx, f) => getAnnouncement(db(), ctx, f.announcementId)],
  ["deleteAnnouncement", (ctx, f) => deleteAnnouncement(db(), ctx, f.announcementId)],
  ["acknowledgeAnnouncement", (ctx, f) => acknowledgeAnnouncement(db(), ctx, f.announcementId)],
  // Phase 14: designer and delegations.
  ["getDefinition", (ctx, f) => getDefinition(db(), ctx, f.definitionId)],
  ["setDefinitionActive", (ctx, f) => setDefinitionActive(db(), ctx, { definitionId: f.definitionId, active: false })],
  [
    "saveDesignedDefinition: foreign company",
    (ctx, f) =>
      saveDesignedDefinition(db(), ctx, {
        subjectType: "leave_request",
        companyId: f.companyId,
        nameAr: "تعريف",
        nameEn: "Definition",
        steps: [{ resolver: { kind: "manager" } }],
      }),
  ],
  ["revokeDelegation", (ctx, f) => revokeDelegation(db(), ctx, f.delegationId)],
  [
    "createDelegation: foreign delegate",
    (ctx, f) =>
      createDelegation(db(), ctx, {
        toMembershipId: f.membershipId,
        startDate: today(),
        endDate: addDays(today(), 3),
        subjectTypes: [],
      }),
  ],
  [
    "createDelegation: foreign approver",
    (ctx, f) =>
      createDelegation(db(), ctx, {
        fromMembershipId: f.membershipId,
        toMembershipId: ownMemberA,
        startDate: today(),
        endDate: addDays(today(), 3),
        subjectTypes: [],
      }),
  ],
  ["withdrawProfileChange", (ctx, f) => withdrawProfileChange(db(), ctx, f.profileChangeId)],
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
      const shift = await tx.shift.findUniqueOrThrow({ where: { id: foreign.shiftId } });
      expect(shift).toMatchObject({ nameEn: "Day", active: true });
      expect(await tx.shiftVersion.count({ where: { shiftId: foreign.shiftId } })).toBe(2);
      const rotation = await tx.rotationPattern.findUniqueOrThrow({ where: { id: foreign.rotationId } });
      expect(rotation.nameEn).toBe("Rotation");
      const assignment = await tx.scheduleAssignment.findUniqueOrThrow({ where: { id: foreign.scheduleAssignmentId } });
      expect(assignment.effectiveTo).toBeNull();
      expect(await tx.scheduleAssignment.count({ where: { employeeId: foreign.employeeId } })).toBe(1);
      expect(await tx.scheduleOverride.count({ where: { id: foreign.overrideId } })).toBe(1);
      expect(await tx.attendanceBranch.count({ where: { id: foreign.attendanceBranchId } })).toBe(1);
      const punch = await tx.attendanceEvent.findUniqueOrThrow({ where: { id: foreign.attendanceEventId } });
      expect(punch.voidedAt).toBeNull();
      expect(await tx.attendanceEvent.count({ where: { employeeId: foreign.employeeId } })).toBe(1);
      const overtime = await tx.overtimeRecord.findUniqueOrThrow({ where: { id: foreign.overtimeId } });
      expect(overtime.status).toBe("pending");
      const leaveType = await tx.leaveType.findUniqueOrThrow({ where: { id: foreign.leaveTypeId } });
      expect(leaveType).toMatchObject({ nameEn: "Annual leave", active: true });
      expect(await tx.leavePolicyVersion.count({ where: { policyId: foreign.leavePolicyId } })).toBe(2);
      expect(await tx.leavePolicyAssignment.count({ where: { id: foreign.leaveAssignmentId } })).toBe(1);
      const leave = await tx.leaveRequest.findUniqueOrThrow({ where: { id: foreign.leaveRequestId } });
      expect(leave.status).toBe("pending");
      expect(await tx.leaveCancellation.count({ where: { requestId: foreign.leaveRequestId } })).toBe(0);
      expect(await tx.leaveLedgerEntry.count({ where: { employeeId: foreign.employeeId } })).toBe(1);
      const component = await tx.salaryComponent.findUniqueOrThrow({ where: { id: foreign.componentId } });
      expect(component).toMatchObject({ nameEn: "Basic salary", active: true, version: 1 });
      const run = await tx.payrollRun.findUniqueOrThrow({ where: { id: foreign.runId } });
      expect(run.status).toBe("draft");
      expect(await tx.payrollRun.count({ where: { reversesRunId: foreign.runId } })).toBe(0);
      expect(await tx.employeeSalary.count({ where: { employeeId: foreign.employeeId } })).toBe(1);
      expect(await tx.payrollInput.count({ where: { employeeId: foreign.employeeId } })).toBe(0);
      const loanType = await tx.loanType.findUniqueOrThrow({ where: { id: foreign.loanTypeId } });
      expect(loanType).toMatchObject({ nameEn: "Personal", active: true });
      const loan = await tx.loan.findUniqueOrThrow({ where: { id: foreign.loanId } });
      expect(loan.status).toBe("requested");
      expect(await tx.loan.count({ where: { employeeId: foreign.employeeId } })).toBe(1);
      const settlement = await tx.finalSettlement.findUniqueOrThrow({ where: { id: foreign.settlementId } });
      expect(settlement).toMatchObject({ status: "calculated", version: 1, workflowInstanceId: null });
      expect(settlement.total.toFixed(2)).toBe("6250.00");
      const lines = await tx.settlementLine.findMany({ where: { settlementId: foreign.settlementId } });
      expect(lines.map((l) => [l.kind, l.amount.toFixed(2), l.overrideReason])).toEqual([["eos", "6250.00", null]]);
      expect(await tx.eosRuleSet.count({ where: { companyId: foreign.companyId } })).toBe(1);
      const hrRequest = await tx.hrRequest.findUniqueOrThrow({ where: { id: foreign.hrRequestId } });
      expect(hrRequest).toMatchObject({ status: "approved", version: 1, responseNote: null });
      const hrType = await tx.hrRequestType.findUniqueOrThrow({ where: { id: foreign.hrRequestTypeId } });
      expect(hrType).toMatchObject({ active: true, version: 1 });
      expect(await tx.hrRequestType.count({ where: { companyId: foreign.companyId, code: "x_type" } })).toBe(0);
      const announcement = await tx.announcement.findUniqueOrThrow({ where: { id: foreign.announcementId } });
      expect(announcement.deletedAt).toBeNull();
      expect(await tx.announcementAck.count({ where: { announcementId: foreign.announcementId } })).toBe(0);
      const change = await tx.employeeEvent.findUniqueOrThrow({ where: { id: foreign.profileChangeId } });
      expect(change.status).toBe("pending");
      const delegation = await tx.delegation.findUniqueOrThrow({ where: { id: foreign.delegationId } });
      expect(delegation).toMatchObject({ revokedAt: null, version: 1 });
      const definition = await tx.workflowDefinition.findUniqueOrThrow({ where: { id: foreign.definitionId } });
      expect(definition.active).toBe(true);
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
    expect((await listShifts(db(), ctxA)).map((x) => x.id)).not.toContain(foreign.shiftId);
    expect((await listRotations(db(), ctxA)).map((x) => x.id)).not.toContain(foreign.rotationId);
    const overtime = await listOvertime(db(), ctxA, { from: addDays(today(), -60), to: addDays(today(), 60) });
    expect(overtime.map((o) => o.id)).not.toContain(foreign.overtimeId);
    const board = await attendanceBoard(db(), ctxA, { date: addDays(today(), -1), page: 1 });
    expect(board.rows.map((r) => r.employeeId)).not.toContain(foreign.employeeId);
    const grid = await scheduleGrid(db(), ctxA, { from: today(), to: addDays(today(), 6), page: 1 });
    expect(grid.rows.map((r) => r.employeeId)).not.toContain(foreign.employeeId);
    expect((await listLeaveTypes(db(), ctxA)).map((x) => x.id)).not.toContain(foreign.leaveTypeId);
    expect((await listLeavePolicies(db(), ctxA)).map((x) => x.id)).not.toContain(foreign.leavePolicyId);
    expect((await leaveCompanyOptions(db(), ctxA)).map((c) => c.id)).not.toContain(foreign.companyId);
    const leave = await listLeaveRequests(db(), ctxA, { page: 1 });
    expect(leave.rows.map((r) => r.id)).not.toContain(foreign.leaveRequestId);
    const month = addDays(today(), 20).slice(0, 7);
    const cal = await leaveCalendar(db(), ctxA, { month });
    expect(cal.entries.map((e) => e.requestId)).not.toContain(foreign.leaveRequestId);
    // Payroll lists filter by company: a foreign company's ID lists nothing.
    expect((await listRuns(db(), ctxA, { companyId: foreign.companyId, page: 1 })).rows).toEqual([]);
    expect((await listRuns(db(), ctxA, { companyId: ownCompanyA, page: 1 })).rows.map((r) => r.id)).not.toContain(
      foreign.runId,
    );
    expect(await listInputs(db(), ctxA, { companyId: foreign.companyId, period: today().slice(0, 7) })).toEqual([]);
    expect(await listLoanTypes(db(), ctxA, foreign.companyId)).toEqual([]);
    const loans = await listLoans(db(), ctxA, { page: 1, status: null });
    expect(loans.rows.map((r) => r.id)).not.toContain(foreign.loanId);
    const settlements = await listSettlements(db(), ctxA, { page: 1 });
    expect(settlements.rows.map((r) => r.id)).not.toContain(foreign.settlementId);
    expect((await listLeavers(db(), ctxA)).map((r) => r.employeeId)).not.toContain(foreign.employeeId);
    expect((await liabilityReport(db(), ctxA)).rows.map((r) => r.companyId)).not.toContain(foreign.companyId);
    expect((await listHrRequests(db(), ctxA, { page: 1 })).rows.map((r) => r.id)).not.toContain(foreign.hrRequestId);
    expect(await listHrRequestTypes(db(), ctxA, foreign.companyId)).toEqual([]);
    expect((await listAnnouncements(db(), ctxA)).map((a) => a.id)).not.toContain(foreign.announcementId);
    expect((await myAnnouncements(db(), ctxA)).map((a) => a.id)).not.toContain(foreign.announcementId);
    expect((await listDefinitions(db(), ctxA)).map((d) => d.id)).not.toContain(foreign.definitionId);
    expect((await allDelegations(db(), ctxA)).map((d) => d.id)).not.toContain(foreign.delegationId);
    expect((await delegationMembers(db(), ctxA)).map((m) => m.id)).not.toContain(foreign.membershipId);
    const log = await listAuditLog(db(), ctxA, { page: 1 });
    expect(log.items.every((e) => e.entityId !== foreign.instanceId)).toBe(true);
  });
});
