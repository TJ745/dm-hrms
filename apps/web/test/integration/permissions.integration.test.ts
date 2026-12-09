// TESTING.md §4 "Permission matrix" (PERMISSIONS §8): DAL operations of each phase × every
// default role, compared with the checked-in expectation table below. "allow" means the
// permission gate let the call through; "deny" means FORBIDDEN.
import { uuidv7 } from "@dmhr/database";
import type { RoleTemplateCode } from "@dmhr/permissions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import { listAccessEvents, listAuditLog } from "@/server/dal/audit-log";
import { expiryDashboard, listDocumentCategories, saveDocumentCategory } from "@/server/dal/documents";
import { hireEmployee, listEmployees, saveBankAccount, saveIdentity } from "@/server/dal/employees/employees";
import { requestImportUpload } from "@/server/dal/employees/import";
import { changeEmployment, peopleChart, setOrgHead } from "@/server/dal/employees/lifecycle";
import {
  assignRole,
  deactivateMember,
  inviteEmployee,
  inviteMember,
  listMembers,
  listOpenInvitations,
  revokeMemberSessions,
} from "@/server/dal/members";
import { listRoles, saveRole } from "@/server/dal/roles";
import { saveBranch, saveQrStation } from "@/server/dal/organization/branches";
import { listCalendars } from "@/server/dal/organization/calendars";
import { listCompanies, saveCompany } from "@/server/dal/organization/companies";
import { scopeOptions } from "@/server/dal/organization/options";
import { addSettingsVersion } from "@/server/dal/organization/settings";
import { departmentChart, saveDepartment } from "@/server/dal/organization/structure";
import { reassignTask, saveWorkflowDefinition } from "@/server/dal/workflow";
import { DomainError } from "@/server/result";
import { documentCategoryInput, hireInput } from "@dmhr/validation";
import { APP_URL, type TestTenant, addMember, closeClients, contextFor, createTenant, db, uniq } from "./fixtures";

type Subject = RoleTemplateCode | "auditor+sensitive";
const SUBJECTS: Subject[] = [
  "account_owner",
  "hr_admin",
  "hr_officer",
  "payroll_officer",
  "finance_approver",
  "manager",
  "employee",
  "auditor",
  "auditor+sensitive",
];

type Op =
  | "listMembers"
  | "listInvitations"
  | "inviteMember"
  | "deactivateMember"
  | "revokeMemberSessions"
  | "listRoles"
  | "saveRole"
  | "assignRole"
  | "listAuditLog"
  | "listAccessEvents"
  | "saveWorkflowDefinition"
  | "reassignTask"
  | "listCompanies"
  | "saveCompany"
  | "addSettingsVersion"
  | "saveBranch"
  | "saveQrStation"
  | "saveDepartment"
  | "listCalendars"
  | "departmentChart"
  | "scopeOptions"
  | "listEmployees"
  | "hireEmployee"
  | "saveIdentity"
  | "saveBankAccount"
  | "changeEmployment"
  | "inviteEmployee"
  | "requestImportUpload"
  | "setOrgHead"
  | "peopleChart"
  | "listDocumentCategories"
  | "saveDocumentCategory"
  | "expiryDashboard";

const Y = "allow" as const;
const N = "deny" as const;

/** The expectation table (PERMISSIONS §6). Columns follow SUBJECTS. */
const EXPECTED: Record<Op, ("allow" | "deny")[]> = {
  //                      owner hr_adm hr_off payroll finance mgr emp audit audit+S
  listMembers: [Y, Y, N, N, N, N, N, Y, Y],
  listInvitations: [Y, Y, N, N, N, N, N, Y, Y],
  inviteMember: [Y, Y, N, N, N, N, N, N, N],
  deactivateMember: [Y, Y, N, N, N, N, N, N, N],
  revokeMemberSessions: [Y, Y, N, N, N, N, N, N, N],
  listRoles: [Y, Y, N, N, N, N, N, Y, Y],
  saveRole: [Y, Y, N, N, N, N, N, N, N],
  assignRole: [Y, Y, N, N, N, N, N, N, N],
  // audit.view is a sensitive group: the Auditor sees it only when the owner opts in (Q11).
  listAuditLog: [Y, Y, N, N, N, N, N, N, Y],
  listAccessEvents: [Y, Y, N, N, N, N, N, Y, Y],
  saveWorkflowDefinition: [Y, Y, N, N, N, N, N, N, N],
  reassignTask: [Y, Y, N, N, N, N, N, N, N],
  // Phase 7: the organization admin pages need the manage permissions; everyone sees the chart.
  // D48 (Phase 8): the HR officer, payroll officer, finance approver and auditor may read them.
  listCompanies: [Y, Y, Y, Y, Y, N, N, Y, Y],
  saveCompany: [Y, Y, N, N, N, N, N, N, N],
  addSettingsVersion: [Y, Y, N, N, N, N, N, N, N],
  saveBranch: [Y, Y, N, N, N, N, N, N, N],
  saveQrStation: [Y, Y, N, N, N, N, N, N, N],
  saveDepartment: [Y, Y, N, N, N, N, N, N, N],
  listCalendars: [Y, Y, Y, Y, Y, N, N, Y, Y],
  departmentChart: [Y, Y, Y, Y, Y, Y, Y, Y, Y],
  scopeOptions: [Y, Y, N, N, N, N, N, N, N],
  // Phase 8: employees (managers see their team), sensitive groups, lifecycle, import, documents.
  listEmployees: [Y, Y, Y, Y, Y, Y, N, Y, Y],
  hireEmployee: [Y, Y, Y, N, N, N, N, N, N],
  saveIdentity: [Y, Y, Y, N, N, N, N, N, N],
  saveBankAccount: [Y, Y, N, Y, N, N, N, N, N],
  changeEmployment: [Y, Y, Y, N, N, N, N, N, N],
  inviteEmployee: [Y, Y, Y, N, N, N, N, N, N],
  requestImportUpload: [Y, Y, Y, N, N, N, N, N, N],
  setOrgHead: [Y, Y, N, N, N, N, N, N, N],
  peopleChart: [Y, Y, Y, Y, Y, Y, Y, Y, Y],
  // Employees and managers read the categories of their own documents (self.document.view).
  listDocumentCategories: [Y, Y, Y, Y, N, Y, Y, Y, Y],
  saveDocumentCategory: [Y, Y, N, N, N, N, N, N, N],
  expiryDashboard: [Y, Y, Y, Y, N, N, N, Y, Y],
};

let t: TestTenant;
let target: string;
let companyId: string;
let branchId: string;
let crSeq = 0;
const NO_ADDRESS = { street: null, building: null, district: null, city: null, postalCode: null };
const contexts = new Map<Subject, TenantContext>();

beforeAll(async () => {
  t = await createTenant();
  target = (await addMember(t, ["employee"], { name: "Target" })).membershipId;
  const owner = await contextFor(t.owner.id, t.slug);
  ({ companyId } = await saveCompany(db(), owner, newCompany()));
  ({ branchId } = await saveBranch(db(), owner, newBranch()));
  for (const subject of SUBJECTS) {
    if (subject === "account_owner") {
      contexts.set(subject, await contextFor(t.owner.id, t.slug));
      continue;
    }
    const role = subject === "auditor+sensitive" ? "auditor" : subject;
    const m = await addMember(t, [role], { includeSensitive: subject === "auditor+sensitive" });
    contexts.set(subject, await contextFor(m.userId, t.slug));
  }
});

afterAll(closeClients);

const OPS: Record<Op, (ctx: TenantContext) => Promise<unknown>> = {
  listMembers: (ctx) => listMembers(db(), ctx),
  listInvitations: (ctx) => listOpenInvitations(db(), ctx),
  inviteMember: (ctx) =>
    inviteMember(
      db(),
      ctx,
      {
        email: `${uniq("inv")}@example.com`,
        roleGrants: [{ roleId: t.roles.employee, scope: { type: "tenant" }, includeSensitive: false }],
      },
      APP_URL,
    ),
  deactivateMember: (ctx) => deactivateMember(db(), ctx, uuidv7()),
  revokeMemberSessions: (ctx) => revokeMemberSessions(db(), ctx, target),
  listRoles: (ctx) => listRoles(db(), ctx),
  saveRole: (ctx) => saveRole(db(), ctx, { nameAr: uniq("دور"), nameEn: uniq("Role"), permissions: ["employee.view"] }),
  assignRole: (ctx) =>
    assignRole(db(), ctx, {
      membershipId: uuidv7(),
      roleId: t.roles.employee,
      scope: { type: "tenant" },
      includeSensitive: false,
    }),
  listAuditLog: (ctx) => listAuditLog(db(), ctx, { page: 1 }),
  listAccessEvents: (ctx) => listAccessEvents(db(), ctx, { page: 1 }),
  saveWorkflowDefinition: (ctx) =>
    saveWorkflowDefinition(db(), ctx, {
      subjectType: "test_subject",
      nameAr: "تعريف",
      nameEn: uniq("Definition"),
      steps: [{ resolver: { kind: "role", roleId: t.roles.hr_admin } }],
    }),
  reassignTask: (ctx) => reassignTask(db(), ctx, { taskId: uuidv7(), toMembershipId: target, comment: "x" }),
  listCompanies: (ctx) => listCompanies(db(), ctx),
  saveCompany: (ctx) => saveCompany(db(), ctx, newCompany()),
  addSettingsVersion: (ctx) =>
    addSettingsVersion(db(), ctx, {
      companyId,
      area: "general",
      effectiveFrom: `2099-01-${String(10 + crSeq++).padStart(2, "0")}`,
      settings: { reportingLineDepth: "ALL" },
    }),
  saveBranch: (ctx) => saveBranch(db(), ctx, newBranch()),
  saveQrStation: (ctx) => saveQrStation(db(), ctx, { branchId, name: "Kiosk", rotationSeconds: 30 }),
  saveDepartment: (ctx) =>
    saveDepartment(db(), ctx, {
      companyId,
      parentId: null,
      code: uniq("D").replace("-", "").slice(0, 12).toUpperCase(),
      nameAr: "قسم",
      nameEn: "Department",
    }),
  listCalendars: (ctx) => listCalendars(db(), ctx, companyId),
  departmentChart: (ctx) => departmentChart(db(), ctx, companyId),
  scopeOptions: (ctx) => scopeOptions(db(), ctx),
  listEmployees: (ctx) =>
    listEmployees(db(), ctx, { q: null, companyId: null, branchId: null, departmentId: null, status: null, page: 1 }),
  hireEmployee: (ctx) =>
    hireEmployee(
      db(),
      ctx,
      hireInput.parse({
        firstNameAr: "سارة",
        familyNameAr: "الصلاحيات",
        firstNameEn: "Sara",
        familyNameEn: "Matrix",
        gender: "female",
        nationality: "SA",
        address: {},
        companyId,
        branchId,
        departmentId: uuidv7(),
        hireDate: "2026-01-01",
      }),
    ),
  saveIdentity: (ctx) =>
    saveIdentity(db(), ctx, {
      employeeId: uuidv7(),
      identityType: "passport",
      identityNumber: "A1234567",
      issueDate: null,
      expiryDate: null,
      expiryHijri: null,
    }),
  saveBankAccount: (ctx) =>
    saveBankAccount(db(), ctx, {
      employeeId: uuidv7(),
      bankName: "Bank",
      iban: "SA0380000000608010167519",
      accountHolder: "X",
      effectiveFrom: "2026-01-01",
    }),
  changeEmployment: (ctx) =>
    changeEmployment(db(), ctx, {
      employeeId: uuidv7(),
      type: "transfer",
      effectiveDate: "2026-01-01",
      companyId,
      branchId,
      departmentId: uuidv7(),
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
  inviteEmployee: (ctx) =>
    inviteEmployee(db(), ctx, { employeeId: uuidv7(), email: `${uniq("e")}@example.com` }, APP_URL),
  requestImportUpload: (ctx) =>
    requestImportUpload(db(), ctx, {
      fileName: "people.xlsx",
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size: 10,
    }),
  setOrgHead: (ctx) => setOrgHead(db(), ctx, { kind: "department", id: uuidv7(), employeeId: null }),
  peopleChart: (ctx) => peopleChart(db(), ctx, { companyId, asOf: "2026-01-01" }),
  listDocumentCategories: (ctx) => listDocumentCategories(db(), ctx),
  saveDocumentCategory: (ctx) =>
    saveDocumentCategory(
      db(),
      ctx,
      documentCategoryInput.parse({
        code: uniq("c").replace("-", "_").toLowerCase(),
        nameAr: "فئة",
        nameEn: "Category",
      }),
    ),
  expiryDashboard: (ctx) => expiryDashboard(db(), ctx, { status: "all", page: 1 }),
};

function newCompany() {
  crSeq += 1;
  return {
    nameAr: "شركة",
    nameEn: uniq("Company"),
    crNumber: `30000000${String(crSeq).padStart(2, "0")}`,
    vatNumber: null,
    address: NO_ADDRESS,
    timezone: "Asia/Riyadh",
    workWeek: [0, 1, 2, 3, 4],
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: `M${crSeq}`,
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
  };
}

function newBranch() {
  return {
    companyId,
    code: uniq("B").replace("-", "").slice(0, 12).toUpperCase(),
    nameAr: "فرع",
    nameEn: "Branch",
    timezone: null,
    address: NO_ADDRESS,
    workCalendarId: null,
  };
}

/** allow = got past the permission gate (it may still fail later, e.g. NOT_FOUND for a random ID). */
async function outcome(fn: () => Promise<unknown>): Promise<"allow" | "deny"> {
  try {
    await fn();
    return "allow";
  } catch (error) {
    if (error instanceof DomainError && error.code === "FORBIDDEN") return "deny";
    if (error instanceof DomainError) return "allow";
    throw error;
  }
}

describe("permission matrix", () => {
  for (const op of Object.keys(EXPECTED) as Op[]) {
    it(op, async () => {
      const actual: ("allow" | "deny")[] = [];
      for (const subject of SUBJECTS) actual.push(await outcome(() => OPS[op](contexts.get(subject)!)));
      expect(Object.fromEntries(SUBJECTS.map((s, i) => [s, actual[i]]))).toEqual(
        Object.fromEntries(SUBJECTS.map((s, i) => [s, EXPECTED[op][i]])),
      );
    });
  }
});
