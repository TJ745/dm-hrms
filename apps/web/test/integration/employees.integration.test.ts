// Phase 8: employees and documents (MODULES E and F) against the real database: effective
// dating, the lifecycle through the workflow, field-level access to sensitive data, the
// all-or-nothing import, document access and signed links, self-service invitations, D48.
import { addDays } from "@dmhr/business-logic";
import { type Tx, withTenant } from "@dmhr/database";
import { type Scanner, ScannerUnavailableError } from "@dmhr/storage";
import { type CompanyInput, type HireInput, hireInput } from "@dmhr/validation";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import "@/server/dal/subjects";
import {
  confirmDocumentUpload,
  documentLink,
  listEmployeeDocuments,
  requestDocumentFromEmployee,
  requestDocumentUpload,
  saveDocumentCategory,
} from "@/server/dal/documents";
import {
  employmentOn,
  getEmployee,
  getEmploymentHistory,
  getMyEmployee,
  hireEmployee,
  listEmployees,
  saveBankAccount,
  saveIdentity,
} from "@/server/dal/employees/employees";
import { commitImport, IMPORT_COLUMNS, requestImportUpload, validateImport } from "@/server/dal/employees/import";
import {
  changeEmployment,
  rehireEmployee,
  setOrgHead,
  submitConfirmation,
  submitExit,
  withdrawEmploymentChange,
} from "@/server/dal/employees/lifecycle";
import { acceptInvitation, inviteEmployee } from "@/server/dal/members";
import { saveBranch } from "@/server/dal/organization/branches";
import { getCompany, listCompanies, saveCompany } from "@/server/dal/organization/companies";
import { saveDepartment } from "@/server/dal/organization/structure";
import { decideTask } from "@/server/dal/workflow";
import { storage } from "@/server/storage";
import {
  APP_URL,
  type TestTenant,
  addMember,
  closeClients,
  contextFor,
  createTenant,
  db,
  expectCode,
  outboxFor,
  ownerContext,
} from "./fixtures";

afterAll(closeClients);

const META = { ip: "203.0.113.30", userAgent: "vitest", requestId: null };
/** Business dates are Riyadh dates (D45). */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());

let seq = 0;
function companyData(): CompanyInput {
  seq += 1;
  const n = String(Date.now() % 1_000_000).padStart(6, "0");
  return {
    nameAr: "شركة الموظفين",
    nameEn: `People Co ${seq}`,
    crNumber: `20${n}${String(seq).padStart(2, "0")}`,
    vatNumber: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    timezone: "Asia/Riyadh",
    workWeek: [0, 1, 2, 3, 4],
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: `P${seq}`,
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
  };
}

type Org = { companyId: string; branchId: string; deptA: string; deptB: string };

/** A company with one branch and two departments. */
async function setupOrg(owner: TenantContext): Promise<Org> {
  const { companyId } = await saveCompany(db(), owner, companyData());
  const address = { street: null, building: null, district: null, city: "Riyadh", postalCode: null };
  const { branchId } = await saveBranch(db(), owner, {
    companyId,
    code: "RUH",
    nameAr: "الرياض",
    nameEn: "Riyadh",
    timezone: null,
    address,
    workCalendarId: null,
  });
  const dept = async (code: string) =>
    (await saveDepartment(db(), owner, { companyId, parentId: null, code, nameAr: `قسم ${code}`, nameEn: code }))
      .departmentId;
  return { companyId, branchId, deptA: await dept("OPS"), deptB: await dept("FIN") };
}

let person = 0;
function hireData(org: Org, over: Record<string, unknown> = {}): HireInput {
  person += 1;
  return hireInput.parse({
    firstNameAr: "سارة",
    familyNameAr: `الاختبار${person}`,
    firstNameEn: "Sara",
    familyNameEn: `Test${person}`,
    gender: "female",
    nationality: "SA",
    address: {},
    companyId: org.companyId,
    branchId: org.branchId,
    departmentId: org.deptA,
    hireDate: addDays(today(), -30),
    ...over,
  });
}

const asOwner = <T>(t: TestTenant, fn: (tx: Tx) => Promise<T>) =>
  withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, fn);

/** Links a member's account to an employee, as an accepted invitation would. */
async function link(t: TestTenant, membershipId: string, employeeId: string) {
  await asOwner(t, (tx) => tx.tenantMembership.update({ where: { id: membershipId }, data: { employeeId } }));
}

/** Approves every open task of an event's workflow, step by step, as whoever it is assigned to. */
async function approveAll(t: TestTenant, eventId: string, approvers: Map<string, TenantContext>) {
  const event = await asOwner(t, (tx) => tx.employeeEvent.findUniqueOrThrow({ where: { id: eventId } }));
  const instanceId = event.workflowInstanceId!;
  expect(instanceId).toBeTruthy();
  for (let i = 0; i < 10; i++) {
    const tasks = await asOwner(t, (tx) =>
      tx.workflowTask.findMany({ where: { tenantId: t.tenantId, instanceId, status: "open" } }),
    );
    if (tasks.length === 0) return;
    for (const task of tasks) {
      const ctx = approvers.get(task.assigneeMembershipId!);
      if (!ctx) throw new Error("a task went to an unexpected approver");
      await decideTask(db(), ctx, { taskId: task.id, decision: "approved" });
    }
  }
}

/** An HR admin to approve lifecycle requests (the requester never approves their own). */
async function approversFor(t: TestTenant, owner: TenantContext) {
  const hrAdmin = await addMember(t, ["hr_admin"], { name: "HR Admin" });
  const admin = await contextFor(hrAdmin.userId, t.slug);
  return new Map([
    [hrAdmin.membershipId, admin],
    [owner.membershipId, owner],
  ]);
}

/** A promotion or transfer, submitted and then approved (D45). */
async function approvedChange(
  t: TestTenant,
  ctx: TenantContext,
  approvers: Map<string, TenantContext>,
  input: Parameters<typeof changeEmployment>[2],
) {
  const submitted = await changeEmployment(db(), ctx, input);
  expect(submitted.status).toBe("pending");
  await approveAll(t, submitted.eventId, approvers);
  return submitted;
}

describe("employment and effective dating (MODULES E AC2)", () => {
  it("hires with a number from the company, then answers where the employee worked on any date", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const org = await setupOrg(owner);
    const hire = addDays(today(), -60);
    const { employeeId, employeeNumber } = await hireEmployee(db(), owner, hireData(org, { hireDate: hire }));
    expect(employeeNumber).toBe("P" + String(seq) + "0001");

    const transfer = addDays(today(), -10);
    const ids = (await getEmployee(db(), owner, employeeId)).place!.ids;
    const approvers = await approversFor(t, owner);
    const pending = await changeEmployment(db(), owner, {
      employeeId,
      type: "transfer",
      effectiveDate: transfer,
      ...ids,
      departmentId: org.deptB,
      note: null,
    });
    // Nothing changes until the transfer is approved, and a second request must wait.
    expect(pending.status).toBe("pending");
    expect((await employmentOn(db(), owner, employeeId, transfer))?.departmentId).toBe(org.deptA);
    await expectCode(
      changeEmployment(db(), owner, { employeeId, type: "promotion", effectiveDate: today(), ...ids, note: null }),
      "CONFLICT",
      "errors.employees.eventPending",
    );
    await approveAll(t, pending.eventId, approvers);
    expect((await employmentOn(db(), owner, employeeId, addDays(transfer, -1)))?.departmentId).toBe(org.deptA);
    expect((await employmentOn(db(), owner, employeeId, transfer))?.departmentId).toBe(org.deptB);
    expect(await employmentOn(db(), owner, employeeId, addDays(hire, -1))).toBeNull();

    // Records are contiguous: the first ends where the second starts (exclusive end).
    const history = await getEmploymentHistory(db(), owner, employeeId);
    expect(history.records).toHaveLength(2);
    const [second, first] = history.records;
    expect(first!.effectiveTo).toBe(second!.effectiveFrom);
    expect(second!.effectiveTo).toBeNull();
  });

  it("refuses overlapping changes and withdraws only a change that hasn't started", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const org = await setupOrg(owner);
    const { employeeId } = await hireEmployee(db(), owner, hireData(org));
    const ids = (await getEmployee(db(), owner, employeeId)).place!.ids;
    const approvers = await approversFor(t, owner);
    const future = addDays(today(), 20);
    const { eventId } = await approvedChange(t, owner, approvers, {
      employeeId,
      type: "promotion",
      effectiveDate: future,
      ...ids,
      departmentId: org.deptB,
      note: null,
    });
    // An earlier change while a later one is planned would leave a gap or an overlap.
    await expectCode(
      changeEmployment(db(), owner, {
        employeeId,
        type: "transfer",
        effectiveDate: addDays(today(), 5),
        ...ids,
        note: null,
      }),
      "BUSINESS_RULE",
      "errors.employees.laterChange",
    );
    await expectCode(
      changeEmployment(db(), owner, { employeeId, type: "transfer", effectiveDate: future, ...ids, note: null }),
      "BUSINESS_RULE",
      "errors.employees.sameDateChange",
    );
    await withdrawEmploymentChange(db(), owner, eventId);
    const history = await getEmploymentHistory(db(), owner, employeeId);
    expect(history.records).toHaveLength(1);
    expect(history.records[0]!.effectiveTo).toBeNull();
    // A change already in effect can't be withdrawn.
    const { eventId: past } = await approvedChange(t, owner, approvers, {
      employeeId,
      type: "transfer",
      effectiveDate: addDays(today(), -1),
      ...ids,
      departmentId: org.deptB,
      note: null,
    });
    await expectCode(withdrawEmploymentChange(db(), owner, past), "BUSINESS_RULE", "errors.employees.notWithdrawable");
  });

  it("refuses a manager who reports to the employee", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const org = await setupOrg(owner);
    const boss = await hireEmployee(db(), owner, hireData(org));
    const report = await hireEmployee(db(), owner, hireData(org, { managerEmployeeId: boss.employeeId }));
    const ids = (await getEmployee(db(), owner, boss.employeeId)).place!.ids;
    await expectCode(
      changeEmployment(db(), owner, {
        employeeId: boss.employeeId,
        type: "transfer",
        effectiveDate: today(),
        ...ids,
        managerEmployeeId: report.employeeId,
        note: null,
      }),
      "BUSINESS_RULE",
      "errors.employees.managerCycle",
    );
  });

  it("counts pre-boarding hires against the employees limit", async () => {
    const t = await createTenant();
    const org = await setupOrg(await ownerContext(t));
    const { platformClient } = await import("./fixtures");
    await platformClient().tenantLimitOverride.upsert({
      where: { tenantId_limitCode: { tenantId: t.tenantId, limitCode: "active_employees" } },
      create: { tenantId: t.tenantId, limitCode: "active_employees", value: 1, reason: "test" },
      update: { value: 1 },
    });
    // Entitlements are read once per request, so the limit applies from the next context.
    const owner = await ownerContext(t);
    await hireEmployee(db(), owner, hireData(org, { hireDate: addDays(today(), 30) }));
    await expectCode(hireEmployee(db(), owner, hireData(org)), "LIMIT_REACHED", "errors.limits.employees");
  });
});

describe("lifecycle through the workflow (D45)", () => {
  it("confirms after approval, ends employment on the exit date, and rehires into a new period", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const org = await setupOrg(owner);
    const hrAdmin = await addMember(t, ["hr_admin"], { name: "HR Admin" });
    const hrOfficer = await addMember(t, ["hr_officer"], { name: "HR Officer" });
    const admin = await contextFor(hrAdmin.userId, t.slug);
    const officer = await contextFor(hrOfficer.userId, t.slug);
    const approvers = new Map([
      [hrAdmin.membershipId, admin],
      [owner.membershipId, owner],
    ]);

    const { employeeId } = await hireEmployee(db(), officer, hireData(org, { hireDate: addDays(today(), -20) }));
    expect((await getEmployee(db(), officer, employeeId)).status).toBe("probation");

    const confirmed = await submitConfirmation(db(), officer, {
      employeeId,
      effectiveDate: today(),
      note: null,
    });
    // Waiting for approval: nothing changed yet, and a second request is refused.
    expect((await getEmployee(db(), officer, employeeId)).status).toBe("probation");
    await expectCode(
      submitConfirmation(db(), officer, { employeeId, effectiveDate: today(), note: null }),
      "CONFLICT",
      "errors.employees.eventPending",
    );
    await approveAll(t, confirmed.eventId, approvers);
    const afterConfirm = await getEmployee(db(), officer, employeeId);
    expect(afterConfirm.status).toBe("active");
    expect(afterConfirm.period!.probationEndDate).toBe(addDays(today(), -1));

    const exitDate = addDays(today(), -1);
    const exit = await submitExit(db(), officer, {
      employeeId,
      kind: "termination",
      noticeGivenOn: addDays(today(), -5),
      lastWorkingDay: exitDate,
      exitDate,
      exitType: "termination",
      reason: "Restructuring",
      idempotencyKey: crypto.randomUUID(),
    });
    await approveAll(t, exit.eventId, approvers);
    const left = await getEmployee(db(), officer, employeeId);
    expect(left.status).toBe("exited");
    expect(left.period!.exitDate).toBe(exitDate);
    expect(await employmentOn(db(), officer, employeeId, today())).toBeNull();
    expect((await employmentOn(db(), officer, employeeId, exitDate))?.departmentId).toBe(org.deptA);

    await rehireEmployee(db(), officer, {
      employeeId,
      hireDate: addDays(today(), 1),
      companyId: org.companyId,
      branchId: org.branchId,
      departmentId: org.deptB,
      teamId: null,
      positionId: null,
      designationId: null,
      gradeId: null,
      employeeCategoryId: null,
      managerEmployeeId: null,
      employmentType: "full_time",
      workCalendarId: null,
      contractType: "open_ended",
      contractEndDate: null,
      probationDays: 0,
      noticeDaysEmployee: 30,
      noticeDaysEmployer: 60,
      note: null,
    });
    const history = await getEmploymentHistory(db(), officer, employeeId);
    expect(history.periods).toHaveLength(2);
    expect(history.periods.find((p) => p.exitDate === exitDate)).toBeDefined();
    expect((await getEmployee(db(), officer, employeeId)).status).toBe("pre_boarding");
  });
});

describe("sensitive fields (MODULES E AC1, PERMISSIONS §3)", () => {
  it("shows identity and bank details only with the sensitive grant, audits each read, and limits managers", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const org = await setupOrg(owner);
    const { employeeId } = await hireEmployee(db(), owner, hireData(org));
    await saveIdentity(db(), owner, {
      employeeId,
      identityType: "national_id",
      identityNumber: "1000000008",
      issueDate: null,
      expiryDate: addDays(today(), 400),
      expiryHijri: null,
    });
    await saveBankAccount(db(), owner, {
      employeeId,
      bankName: "Test Bank",
      iban: "SA0380000000608010167519",
      accountHolder: "Sara Test",
      effectiveFrom: today(),
    });

    // The HR officer template holds identity but not bank (PERMISSIONS §5).
    const officer = await contextFor((await addMember(t, ["hr_officer"])).userId, t.slug);
    const seen = await getEmployee(db(), officer, employeeId);
    expect(seen.profile).not.toBeNull();
    expect(seen.identities?.[0]?.number).toBe("1000000008");
    expect(seen.bankAccounts).toBeNull();

    const sensitive = await contextFor((await addMember(t, ["auditor"], { includeSensitive: true })).userId, t.slug);
    const full = await getEmployee(db(), sensitive, employeeId);
    expect(full.identities?.[0]?.number).toBe("1000000008");
    expect(full.bankAccounts?.[0]?.iban).toBe("SA0380000000608010167519");
    const audits = await asOwner(t, (tx) =>
      tx.auditLog.findMany({
        where: { tenantId: t.tenantId, action: "employee.sensitive_read", entityId: employeeId },
        orderBy: { id: "asc" }, // UUIDv7: in insertion order
      }),
    );
    expect(audits.map((a) => [a.actorMembershipId, (a.changes as { groups: string[] }).groups])).toEqual([
      [officer.membershipId, ["identity"]],
      [sensitive.membershipId, ["identity", "bank"]],
    ]);

    // A manager sees their report's job details only; someone else's report doesn't exist for them.
    const managerMember = await addMember(t, ["manager"]);
    const managerEmployee = await hireEmployee(db(), owner, hireData(org));
    await link(t, managerMember.membershipId, managerEmployee.employeeId);
    const report = await hireEmployee(db(), owner, hireData(org, { managerEmployeeId: managerEmployee.employeeId }));
    const manager = await contextFor(managerMember.userId, t.slug);
    const limited = await getEmployee(db(), manager, report.employeeId);
    expect(limited.level).toBe("limited");
    expect(limited.profile).toBeNull();
    expect(limited.period).toBeNull();
    expect(limited.identities).toBeNull();
    await expectCode(getEmployee(db(), manager, employeeId), "NOT_FOUND");
    const list = await listEmployees(db(), manager, {
      status: null,
      q: null,
      companyId: null,
      branchId: null,
      departmentId: null,
      page: 1,
    });
    expect(list.items.map((e) => e.id)).toEqual([report.employeeId]);

    // An employee sees their own identity and bank details, and nobody else.
    const selfMember = await addMember(t, ["employee"]);
    await link(t, selfMember.membershipId, employeeId);
    const self = await contextFor(selfMember.userId, t.slug);
    const mine = await getMyEmployee(db(), self);
    expect(mine?.level).toBe("self");
    expect(mine?.identities?.[0]?.number).toBe("1000000008");
    await expectCode(getEmployee(db(), self, report.employeeId), "NOT_FOUND");
  });
});

describe("self-service invitations (D46)", () => {
  it("links the accepted account to the employee with the Employee role", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const org = await setupOrg(owner);
    const { employeeId } = await hireEmployee(db(), owner, hireData(org));
    const email = `${crypto.randomUUID()}@example.com`;
    const sent = await inviteEmployee(db(), owner, { employeeId, email }, APP_URL);
    expect(sent.linked).toBe(false);
    const events = await outboxFor(t.tenantId, "email.send");
    const token = (events.at(-1)!.payload as { params: { link: string } }).params.link.split("/invite/")[1]!;
    const user = await db().user.create({
      data: { name: "Sara", email, emailVerified: true },
      select: { id: true, email: true },
    });
    await acceptInvitation(db(), { token, user, meta: META });
    const ctx = await contextFor(user.id, t.slug);
    expect(ctx.employeeId).toBe(employeeId);
    expect((await getMyEmployee(db(), ctx))?.id).toBe(employeeId);
    await expectCode(
      inviteEmployee(db(), owner, { employeeId, email }, APP_URL),
      "BUSINESS_RULE",
      "errors.employees.alreadyLinked",
    );
  });
});

describe("organization heads and read-only views (D41, D48)", () => {
  it("sets a department head who works in the company and lets HR officers read the company", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const org = await setupOrg(owner);
    const other = await setupOrg(owner);
    const head = await hireEmployee(db(), owner, hireData(org));
    const elsewhere = await hireEmployee(db(), owner, hireData(other));
    await setOrgHead(db(), owner, { kind: "department", id: org.deptA, employeeId: head.employeeId });
    await expectCode(
      setOrgHead(db(), owner, { kind: "department", id: org.deptA, employeeId: elsewhere.employeeId }),
      "VALIDATION",
    );
    const stored = await asOwner(t, (tx) => tx.department.findUniqueOrThrow({ where: { id: org.deptA } }));
    expect(stored.headEmployeeId).toBe(head.employeeId);

    const officer = await contextFor((await addMember(t, ["hr_officer"])).userId, t.slug);
    expect((await listCompanies(db(), officer)).map((c) => c.id)).toContain(org.companyId);
    expect((await getCompany(db(), officer, org.companyId)).id).toBe(org.companyId);
    await expectCode(saveCompany(db(), officer, { ...companyData(), companyId: org.companyId }), "FORBIDDEN");
  });
});

// --- Files: import and documents need the object store ---------------------------------------

let storageUp = false;
beforeAll(async () => {
  try {
    await storage().head("t/00000000-0000-0000-0000-000000000000/documents/00000000-0000-0000-0000-000000000000");
    storageUp = true;
  } catch {
    storageUp = false;
  }
});

async function put(url: string, bytes: Uint8Array, contentType: string) {
  const res = await fetch(url, {
    method: "PUT",
    body: new Uint8Array(bytes),
    headers: { "content-type": contentType },
  });
  expect(res.ok).toBe(true);
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" as const;

async function workbook(rows: Record<string, string>[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("employees");
  sheet.addRow([...IMPORT_COLUMNS]);
  for (const r of rows) sheet.addRow(IMPORT_COLUMNS.map((c) => r[c] ?? ""));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const row = (n: number, over: Record<string, string> = {}) => ({
  first_name_ar: "خالد",
  family_name_ar: `المستورد${n}`,
  first_name_en: "Khalid",
  family_name_en: `Imported${n}`,
  gender: "male",
  nationality: "SA",
  hire_date: addDays(today(), -5),
  branch_code: "RUH",
  department_code: "OPS",
  ...over,
});

describe("Excel import (MODULES E AC3)", () => {
  async function upload(owner: TenantContext, companyId: string, bytes: Uint8Array) {
    const { fileId, uploadUrl } = await requestImportUpload(db(), owner, {
      fileName: "employees.xlsx",
      contentType: XLSX,
      size: bytes.length,
    });
    await put(uploadUrl, bytes, XLSX);
    return validateImport(db(), owner, { fileId, companyId });
  }
  const count = (t: TestTenant) => asOwner(t, (tx) => tx.employee.count({ where: { tenantId: t.tenantId } }));

  it("reports every bad row and saves nothing, then creates all rows of a valid file at once", async (ctx) => {
    if (!storageUp) ctx.skip();
    const t = await createTenant();
    const owner = await ownerContext(t);
    const org = await setupOrg(owner);

    const bad = await upload(
      owner,
      org.companyId,
      await workbook([row(1), row(2, { branch_code: "NOPE" }), row(3, { gender: "x" })]),
    );
    expect(bad.summary.rows).toBe(3);
    expect(bad.summary.errors.map((e) => [e.row, e.column])).toEqual(
      expect.arrayContaining([
        [3, "branch_code"],
        [4, "gender"],
      ]),
    );
    await expectCode(commitImport(db(), owner, bad.batchId), "BUSINESS_RULE", "errors.import.notValidated");
    expect(await count(t)).toBe(0);

    const good = await upload(owner, org.companyId, await workbook([row(4), row(5), row(6)]));
    expect(good.summary.errors).toEqual([]);
    expect(await commitImport(db(), owner, good.batchId)).toEqual({ created: 3 });
    expect(await count(t)).toBe(3);
    // A batch is committed once.
    await expectCode(commitImport(db(), owner, good.batchId), "BUSINESS_RULE", "errors.import.notValidated");
  });

  it("re-checks at commit and creates nothing when the data changed since the check", async (ctx) => {
    if (!storageUp) ctx.skip();
    const t = await createTenant();
    const owner = await ownerContext(t);
    const org = await setupOrg(owner);
    const checked = await upload(
      owner,
      org.companyId,
      await workbook([row(7, { employee_number: "X-1" }), row(8, { employee_number: "X-2" })]),
    );
    expect(checked.summary.errors).toEqual([]);
    // Someone takes one of the numbers before the commit.
    const { employeeId } = await hireEmployee(db(), owner, hireData(org));
    await asOwner(t, (tx) => tx.employee.update({ where: { id: employeeId }, data: { employeeNumber: "X-2" } }));
    await expectCode(
      commitImport(db(), owner, checked.batchId),
      "BUSINESS_RULE",
      "errors.import.changedSinceValidation",
    );
    expect(await count(t)).toBe(1);
  });
});

describe("documents (MODULES F)", () => {
  const PDF = new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(200, 32)]));
  const PNG_AS_PDF = new Uint8Array(Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));

  async function uploadDoc(
    ctx: TenantContext,
    employeeId: string,
    categoryId: string,
    bytes: Uint8Array = PDF,
  ): Promise<string> {
    const input = {
      mode: "new" as const,
      ownerType: "employee" as const,
      employeeId,
      companyId: null,
      categoryId,
      title: "Contract",
      number: null,
      issueDate: null,
      expiryDate: null,
      expiryHijri: null,
      fileName: "contract.pdf",
      contentType: "application/pdf" as const,
      size: bytes.length,
    };
    const { fileId, uploadUrl } = await requestDocumentUpload(db(), ctx, input);
    await put(uploadUrl, bytes, "application/pdf");
    return (await confirmDocumentUpload(db(), ctx, input, fileId)).documentId;
  }

  it("checks the bytes, hides sensitive categories, gives short signed links and lets the employee upload what HR asked for", async (ctx) => {
    if (!storageUp) ctx.skip();
    const t = await createTenant();
    const owner = await ownerContext(t);
    const org = await setupOrg(owner);
    const { employeeId } = await hireEmployee(db(), owner, hireData(org));
    const normal = await saveDocumentCategory(db(), owner, {
      code: "contract_copy",
      nameAr: "عقد",
      nameEn: "Contract",
      tracksExpiry: false,
      reminderOffsets: [],
      sensitivity: "normal",
      appliesTo: "employee",
    });
    const secret = await saveDocumentCategory(db(), owner, {
      code: "disciplinary",
      nameAr: "إنذار",
      nameEn: "Warning",
      tracksExpiry: false,
      reminderOffsets: [],
      sensitivity: "confidential",
      appliesTo: "employee",
    });

    // Declared PDF, but the bytes are a PNG: refused and discarded.
    await expectCode(
      uploadDoc(owner, employeeId, normal.id, PNG_AS_PDF),
      "BUSINESS_RULE",
      "errors.files.documentMismatch",
    );

    const docId = await uploadDoc(owner, employeeId, normal.id);
    await uploadDoc(owner, employeeId, secret.id);

    // HR without the confidential permission sees the normal document only.
    const officer = await contextFor((await addMember(t, ["hr_officer"])).userId, t.slug);
    const seen = await listEmployeeDocuments(db(), officer, employeeId);
    expect(seen.items.map((d) => d.id)).toEqual([docId]);

    // The signed link lasts at most five minutes, and opening it is audited.
    const versionId = seen.items[0]!.current!.versionId;
    const { url } = await documentLink(db(), officer, { versionId, disposition: "attachment" });
    const expires = Number(new URL(url).searchParams.get("X-Amz-Expires"));
    expect(expires).toBeGreaterThan(0);
    expect(expires).toBeLessThanOrEqual(300);
    expect((await fetch(url)).ok).toBe(true);
    const audits = await asOwner(t, (tx) =>
      tx.auditLog.count({
        where: { tenantId: t.tenantId, action: { startsWith: "document." }, actorMembershipId: officer.membershipId },
      }),
    );
    expect(audits).toBeGreaterThan(0);

    // Another employee can't see this employee's documents; the employee sees all of their own.
    const otherMember = await addMember(t, ["employee"]);
    const otherEmployee = await hireEmployee(db(), owner, hireData(org));
    await link(t, otherMember.membershipId, otherEmployee.employeeId);
    const other = await contextFor(otherMember.userId, t.slug);
    await expectCode(listEmployeeDocuments(db(), other, employeeId), "NOT_FOUND");
    await expectCode(documentLink(db(), other, { versionId, disposition: "inline" }), "NOT_FOUND");

    const selfMember = await addMember(t, ["employee"]);
    await link(t, selfMember.membershipId, employeeId);
    const self = await contextFor(selfMember.userId, t.slug);
    expect((await listEmployeeDocuments(db(), self, employeeId)).items).toHaveLength(2);

    // HR asks for a document; the employee uploads it, but can't add documents of their own.
    const { documentId } = await requestDocumentFromEmployee(db(), owner, {
      employeeId,
      categoryId: normal.id,
      title: "Degree certificate",
      requestNote: null,
    });
    await expectCode(uploadDoc(self, employeeId, normal.id), "NOT_FOUND");
    const version = {
      mode: "version" as const,
      documentId,
      note: null,
      fileName: "degree.pdf",
      contentType: "application/pdf" as const,
      size: PDF.length,
    };
    const { fileId, uploadUrl } = await requestDocumentUpload(db(), self, version);
    await put(uploadUrl, PDF, "application/pdf");
    await confirmDocumentUpload(db(), self, version, fileId);
    const fulfilled = (await listEmployeeDocuments(db(), self, employeeId)).items.find((d) => d.id === documentId);
    expect(fulfilled?.status).not.toBe("requested");
    expect(fulfilled?.current?.version).toBe(1);
    // Once fulfilled, a second upload is HR's to make.
    await expectCode(requestDocumentUpload(db(), self, version), "NOT_FOUND");
  });

  // Phase 17 (D81). The scanner's verdicts are injected here; the clamd protocol itself is tested
  // in @dmhr/storage (EICAR through a real ClamAV), since EICAR can't pass the PDF byte check.
  it("scans uploads before they're usable: infected files are deleted and audited, a scanner outage fails closed", async (ctx) => {
    if (!storageUp) ctx.skip();
    const g = globalThis as unknown as { dmhrScanner?: Scanner | null };
    const before = g.dmhrScanner;
    try {
      const t = await createTenant();
      const owner = await ownerContext(t);
      const org = await setupOrg(owner);
      const { employeeId } = await hireEmployee(db(), owner, hireData(org));
      const category = await saveDocumentCategory(db(), owner, {
        code: "scanned",
        nameAr: "ممسوح",
        nameEn: "Scanned",
        tracksExpiry: false,
        reminderOffsets: [],
        sensitivity: "normal",
        appliesTo: "employee",
      });
      const fileRow = (id: string) =>
        asOwner(t, (tx) =>
          tx.fileObject.findUniqueOrThrow({ where: { id }, select: { state: true, storageKey: true } }),
        );
      const input = {
        mode: "new" as const,
        ownerType: "employee" as const,
        employeeId,
        companyId: null,
        categoryId: category.id,
        title: "Scanned",
        number: null,
        issueDate: null,
        expiryDate: null,
        expiryHijri: null,
        fileName: "scanned.pdf",
        contentType: "application/pdf" as const,
        size: PDF.length,
      };

      // Infected: refused, the row deleted, the object gone, the signature audited.
      g.dmhrScanner = { scan: async () => ({ clean: false, signature: "Test.Malware-1" }) };
      const infected = await requestDocumentUpload(db(), owner, input);
      await put(infected.uploadUrl, PDF, "application/pdf");
      await expectCode(
        confirmDocumentUpload(db(), owner, input, infected.fileId),
        "BUSINESS_RULE",
        "errors.files.malware",
      );
      const gone = await fileRow(infected.fileId);
      expect(gone.state).toBe("deleted");
      expect(await storage().head(gone.storageKey)).toBeNull();
      const entry = await asOwner(t, (tx) =>
        tx.auditLog.findFirstOrThrow({
          where: { tenantId: t.tenantId, action: "file.malware_rejected", entityId: infected.fileId },
        }),
      );
      expect(entry.changes).toMatchObject({ purpose: "document", signature: "Test.Malware-1" });
      expect((await listEmployeeDocuments(db(), owner, employeeId)).items).toEqual([]);

      // Scanner down: refused for now, the upload kept pending, and confirming again works.
      g.dmhrScanner = {
        scan: async () => {
          throw new ScannerUnavailableError("malware scanner: connect ECONNREFUSED");
        },
      };
      const waiting = await requestDocumentUpload(db(), owner, input);
      await put(waiting.uploadUrl, PDF, "application/pdf");
      await expectCode(
        confirmDocumentUpload(db(), owner, input, waiting.fileId),
        "BUSINESS_RULE",
        "errors.files.scanUnavailable",
      );
      expect((await fileRow(waiting.fileId)).state).toBe("pending");

      g.dmhrScanner = { scan: async () => ({ clean: true }) };
      await confirmDocumentUpload(db(), owner, input, waiting.fileId);
      expect((await fileRow(waiting.fileId)).state).toBe("active");
      expect((await listEmployeeDocuments(db(), owner, employeeId)).items).toHaveLength(1);
    } finally {
      g.dmhrScanner = before;
    }
  });
});
