// Phase 13: employee and manager portals (MODULES M, N; D65–D68) against the real database:
// HR requests (presets, form answers, HR-only approval, fulfilment, scope), profile change
// requests applied on approval, announcements (audience, publish time, acknowledgement and the
// worker's notification), the manager's team limited to the reporting line (Module N AC), and
// bulk approval that checks each request on its own.
import { addDays } from "@dmhr/business-logic";
import { type Tx, withTenant } from "@dmhr/database";
import {
  type CompanyInput,
  type HireInput,
  announcementCreateInput,
  hireInput,
  hrRequestTypeCreateInput,
  leaveRequestInput,
  profileChangeInput,
} from "@dmhr/validation";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import "@/server/dal/subjects";
import { bulkApprove } from "@/server/dal/engagement/approvals";
import {
  acknowledgeAnnouncement,
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncement,
  myAnnouncements,
} from "@/server/dal/engagement/announcements";
import {
  createHrRequestType,
  fulfilHrRequest,
  getHrRequest,
  listHrRequestTypes,
  listHrRequests,
  submitHrRequest,
  updateHrRequestType,
  withdrawHrRequest,
} from "@/server/dal/engagement/hr-requests";
import { myProfileChanges, requestProfileChange } from "@/server/dal/engagement/profile-changes";
import { teamDashboard, teamReport } from "@/server/dal/engagement/team";
import { getEmployee, getEmployeeRelations, hireEmployee, saveDependant } from "@/server/dal/employees/employees";
import { adjustLeaveBalance } from "@/server/dal/leave/balances";
import { submitLeaveRequest } from "@/server/dal/leave/requests";
import { createLeaveType } from "@/server/dal/leave/types";
import { getLeaveRequest } from "@/server/dal/leave/views";
import { saveBranch } from "@/server/dal/organization/branches";
import { saveCompany } from "@/server/dal/organization/companies";
import { saveDepartment } from "@/server/dal/organization/structure";
import { decideTask } from "@/server/dal/workflow";
import { publishAnnouncements } from "../../../worker/src/engagement/announcements";
import {
  type TestTenant,
  addMember,
  closeClients,
  contextFor,
  createTenant,
  db,
  expectCode,
  ownerContext,
  platformClient,
} from "./fixtures";

afterAll(closeClients);

const TZ = "Asia/Riyadh";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
/** A Riyadh datetime-local value `minutes` from now (floored to the minute). */
const riyadh = (minutes = 0) => new Date(Date.now() + minutes * 60_000 + 3 * 3_600_000).toISOString().slice(0, 16);

function companyData(): CompanyInput {
  const n = String(Date.now() % 100_000_000).padStart(8, "0");
  return {
    nameAr: "شركة البوابة",
    nameEn: "Portal Co",
    crNumber: `40${n}`,
    vatNumber: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    timezone: TZ,
    workWeek: [0, 1, 2, 3, 4, 5, 6],
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: "P",
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
  };
}

type Setup = {
  t: TestTenant;
  owner: TenantContext;
  hr: TenantContext;
  hrMembershipId: string;
  manager: TenantContext;
  managerEmployeeId: string;
  emp: TenantContext;
  empMembershipId: string;
  employeeId: string;
  outsider: TenantContext;
  outsiderEmployeeId: string;
  companyId: string;
  opsId: string;
  salesId: string;
};

let person = 0;
function hireData(org: { companyId: string; branchId: string; departmentId: string }, over: Partial<HireInput> = {}) {
  person += 1;
  return hireInput.parse({
    firstNameAr: "ريم",
    familyNameAr: `البوابة${person}`,
    firstNameEn: "Reem",
    familyNameEn: `Portal${person}`,
    gender: "female",
    nationality: "SA",
    address: {},
    hireDate: addDays(today(), -400),
    ...org,
    ...over,
  });
}

/**
 * One company with two departments: a manager and their report in Operations, an outsider in
 * Sales who reports to nobody, and an HR admin. Each person has a member account.
 */
async function setup(): Promise<Setup> {
  const t = await createTenant();
  const owner = await ownerContext(t);
  const { companyId } = await saveCompany(db(), owner, companyData());
  const { branchId } = await saveBranch(db(), owner, {
    companyId,
    code: "HQ",
    nameAr: "المقر",
    nameEn: "HQ",
    timezone: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    workCalendarId: null,
  });
  const dept = (code: string) =>
    saveDepartment(db(), owner, { companyId, parentId: null, code, nameAr: code, nameEn: code });
  const { departmentId: opsId } = await dept("OPS");
  const { departmentId: salesId } = await dept("SALES");
  const ops = { companyId, branchId, departmentId: opsId };
  const { employeeId: managerEmployeeId } = await hireEmployee(db(), owner, hireData(ops));
  const { employeeId } = await hireEmployee(db(), owner, hireData(ops, { managerEmployeeId }));
  const { employeeId: outsiderEmployeeId } = await hireEmployee(
    db(),
    owner,
    hireData({ companyId, branchId, departmentId: salesId }),
  );
  const link = async (roles: Parameters<typeof addMember>[1], id: string | null, name: string) => {
    const m = await addMember(t, roles, { name });
    if (id)
      await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
        tx.tenantMembership.update({ where: { id: m.membershipId }, data: { employeeId: id } }),
      );
    return { ctx: await contextFor(m.userId, t.slug), membershipId: m.membershipId };
  };
  const manager = await link(["employee", "manager"], managerEmployeeId, "Manager");
  const emp = await link(["employee"], employeeId, "Employee");
  const outsider = await link(["employee"], outsiderEmployeeId, "Outsider");
  const hr = await link(["hr_admin"], null, "HR Admin");
  return {
    t,
    owner,
    hr: hr.ctx,
    hrMembershipId: hr.membershipId,
    manager: manager.ctx,
    managerEmployeeId,
    emp: emp.ctx,
    empMembershipId: emp.membershipId,
    employeeId,
    outsider: outsider.ctx,
    outsiderEmployeeId,
    companyId,
    opsId,
    salesId,
  };
}

const asOwner = <T>(s: Setup, fn: (tx: Tx) => Promise<T>) =>
  withTenant(db(), { tenantId: s.t.tenantId, userId: s.t.owner.id }, fn);

async function openTasksOf(s: Setup, instanceId: string) {
  return asOwner(s, (tx) =>
    tx.workflowTask.findMany({ where: { tenantId: s.t.tenantId, instanceId, status: "open" } }),
  );
}

/** Approves the single open task of an instance as `ctx` (which must be its assignee). */
async function approveAs(s: Setup, ctx: TenantContext, instanceId: string) {
  const [task] = await openTasksOf(s, instanceId);
  expect(task?.assigneeMembershipId).toBe(ctx.membershipId);
  await decideTask(db(), ctx, { taskId: task!.id, decision: "approved" });
}

let s: Setup;
beforeAll(async () => {
  s = await setup();
});

describe("HR requests (MODULES M, D66)", () => {
  it("seeds the presets, checks answers, routes to HR only and completes on fulfilment", async () => {
    const types = await listHrRequestTypes(db(), s.hr, s.companyId);
    expect(types.map((x) => x.code).sort()).toEqual(["experience_letter", "general_request", "salary_certificate"]);
    const salary = types.find((x) => x.code === "salary_certificate")!;
    const general = types.find((x) => x.code === "general_request")!;

    // A required answer is missing.
    await expect(submitHrRequest(db(), s.emp, { typeId: salary.id, answers: {} })).rejects.toMatchObject({
      code: "VALIDATION",
      fieldErrors: { "answers.addressedTo": expect.any(Array) },
    });

    const r = await submitHrRequest(db(), s.emp, { typeId: salary.id, answers: { addressedTo: "Al Rajhi Bank" } });
    expect(r.status).toBe("pending");
    const detail = await getHrRequest(db(), s.emp, r.requestId);
    expect(detail).toMatchObject({ own: true, canWithdraw: true, canFulfil: false });
    expect(detail.answers.find((a) => a.key === "addressedTo")?.value).toBe("Al Rajhi Bank");
    // HR approves, not the employee's manager (D66); the manager can't even see it.
    const [task] = await openTasksOf(s, detail.workflowInstanceId!);
    expect(task?.assigneeMembershipId).toBe(s.hrMembershipId);
    await expectCode(getHrRequest(db(), s.manager, r.requestId), "NOT_FOUND");
    await expectCode(getHrRequest(db(), s.outsider, r.requestId), "NOT_FOUND");
    expect((await listHrRequests(db(), s.hr, { page: 1 })).rows.map((x) => x.id)).toContain(r.requestId);

    await approveAs(s, s.hr, detail.workflowInstanceId!);
    expect((await getHrRequest(db(), s.hr, r.requestId)).status).toBe("approved");
    // A certificate needs its response document.
    await expectCode(fulfilHrRequest(db(), s.hr, { requestId: r.requestId, fileId: null, note: null }), "VALIDATION");
    await expectCode(fulfilHrRequest(db(), s.emp, { requestId: r.requestId, fileId: null, note: null }), "FORBIDDEN");

    // A general request is complete once approved.
    const g = await submitHrRequest(db(), s.emp, { typeId: general.id, answers: { details: "Parking permit" } });
    await approveAs(s, s.hr, (await getHrRequest(db(), s.emp, g.requestId)).workflowInstanceId!);
    expect((await getHrRequest(db(), s.emp, g.requestId)).status).toBe("fulfilled");

    // Withdrawn before HR decides.
    const w = await submitHrRequest(db(), s.emp, { typeId: general.id, answers: { details: "Never mind" } });
    await withdrawHrRequest(db(), s.emp, w.requestId);
    expect((await getHrRequest(db(), s.emp, w.requestId)).status).toBe("cancelled");
    await expectCode(withdrawHrRequest(db(), s.outsider, g.requestId), "NOT_FOUND");
  });

  it("lets HR add a type with its own form; fulfilment notifies the employee", async () => {
    const bad = hrRequestTypeCreateInput.safeParse({
      companyId: s.companyId,
      code: "dup",
      nameAr: "مكرر",
      nameEn: "Duplicate",
      formSchema: JSON.stringify({
        fields: [
          { key: "a", kind: "text", labelAr: "أ", labelEn: "A" },
          { key: "a", kind: "date", labelAr: "ب", labelEn: "B" },
        ],
      }),
    });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((i) => i.path.join("."))).toEqual(["formSchema"]);

    const input = hrRequestTypeCreateInput.parse({
      companyId: s.companyId,
      code: "visa_letter",
      nameAr: "خطاب تأشيرة",
      nameEn: "Visa letter",
      requiresResponseFile: "on",
      formSchema: JSON.stringify({
        fields: [
          {
            key: "country",
            kind: "select",
            labelAr: "الدولة",
            labelEn: "Country",
            required: true,
            options: [
              { value: "uk", labelAr: "بريطانيا", labelEn: "UK" },
              { value: "fr", labelAr: "فرنسا", labelEn: "France" },
            ],
          },
          { key: "travelOn", kind: "date", labelAr: "تاريخ السفر", labelEn: "Travel date" },
        ],
      }),
    });
    const { id } = await createHrRequestType(db(), s.hr, input);
    await expectCode(createHrRequestType(db(), s.hr, input), "BUSINESS_RULE", "errors.org.codeTaken");
    await expectCode(createHrRequestType(db(), s.emp, { ...input, code: "nope" }), "FORBIDDEN");
    await expectCode(submitHrRequest(db(), s.emp, { typeId: id, answers: { country: "us" } }), "VALIDATION");
    const r = await submitHrRequest(db(), s.emp, {
      typeId: id,
      answers: { country: "fr", travelOn: addDays(today(), 30) },
    });
    const detail = await getHrRequest(db(), s.hr, r.requestId);
    expect(detail.answers.find((a) => a.key === "country")?.display).toBe("فرنسا · France");
    await approveAs(s, s.hr, detail.workflowInstanceId!);

    // HR decides the letter goes out by email instead: no document needed any more.
    const type = (await listHrRequestTypes(db(), s.hr, s.companyId)).find((x) => x.id === id)!;
    await updateHrRequestType(db(), s.hr, {
      typeId: id,
      expectedVersion: type.version,
      nameAr: type.nameAr,
      nameEn: type.nameEn,
      descriptionAr: null,
      descriptionEn: null,
      requiresResponseFile: false,
      formSchema: type.formSchema,
      active: true,
    });
    await fulfilHrRequest(db(), s.hr, { requestId: r.requestId, fileId: null, note: "Sent to your email." });
    const done = await getHrRequest(db(), s.emp, r.requestId);
    expect(done).toMatchObject({ status: "fulfilled", responseNote: "Sent to your email.", hasResponseFile: false });
    const notes = await asOwner(s, (tx) =>
      tx.notification.findMany({
        where: { tenantId: s.t.tenantId, recipientMembershipId: s.empMembershipId, entityId: r.requestId },
      }),
    );
    expect(notes.map((n) => n.eventCode)).toContain("engagement.hrRequestFulfilled");
    await expectCode(
      fulfilHrRequest(db(), s.hr, { requestId: r.requestId, fileId: null, note: null }),
      "BUSINESS_RULE",
    );
  });
});

describe("profile change requests (D65)", () => {
  it("applies contact details on HR's approval; one request waits at a time", async () => {
    const change = profileChangeInput.parse({
      section: "contact",
      mobile: "+966501234567",
      personalEmail: "reem@example.com",
      address: { city: "Jeddah", district: "Al Rawdah" },
      maritalStatus: "married",
    });
    const r = await requestProfileChange(db(), s.emp, change);
    expect(r.status).toBe("pending");
    await expectCode(requestProfileChange(db(), s.emp, change), "CONFLICT", "errors.profileChanges.pending");
    // The employee's profile hasn't changed yet.
    expect((await getEmployee(db(), s.emp, s.employeeId)).profile?.mobile).not.toBe("+966501234567");
    const [mine] = await myProfileChanges(db(), s.emp);
    expect(mine).toMatchObject({ id: r.eventId, section: "contact", status: "pending" });
    const [task] = await openTasksOf(s, mine!.workflowInstanceId!);
    expect(task?.assigneeMembershipId).toBe(s.hrMembershipId);
    await approveAs(s, s.hr, mine!.workflowInstanceId!);
    const profile = (await getEmployee(db(), s.emp, s.employeeId)).profile!;
    expect(profile).toMatchObject({
      mobile: "+966501234567",
      personalEmail: "reem@example.com",
      maritalStatus: "married",
    });
    expect(profile.address.city).toBe("Jeddah");
    expect((await myProfileChanges(db(), s.emp))[0]?.status).toBe("applied");
  });

  it("keeps a dependant's identity number and replaces emergency contacts", async () => {
    await saveDependant(db(), s.owner, {
      employeeId: s.employeeId,
      id: null,
      nameAr: "سلمان",
      nameEn: "Salman",
      relationship: "son",
      birthDate: "2018-03-01",
      identityNumber: "1122334455",
    } as never);
    const [existing] = (await getEmployeeRelations(db(), s.owner, s.employeeId)).dependants;
    // Someone else's dependant can't be named.
    await expectCode(
      requestProfileChange(
        db(),
        s.outsider,
        profileChangeInput.parse({
          section: "dependants",
          dependants: [{ id: existing!.id, nameAr: "س", nameEn: "S", relationship: "son" }],
        }),
      ),
      "NOT_FOUND",
    );
    const r = await requestProfileChange(
      db(),
      s.emp,
      profileChangeInput.parse({
        section: "dependants",
        dependants: [
          { id: existing!.id, nameAr: "سلمان", nameEn: "Salman A.", relationship: "son", birthDate: "2018-03-01" },
          { nameAr: "نورة", nameEn: "Noura", relationship: "daughter", birthDate: "2021-07-15" },
        ],
      }),
    );
    const instance = (await myProfileChanges(db(), s.emp)).find((c) => c.id === r.eventId)!.workflowInstanceId!;
    await approveAs(s, s.hr, instance);
    const after = (await getEmployeeRelations(db(), s.owner, s.employeeId)).dependants;
    expect(after).toHaveLength(2);
    expect(after.find((d) => d.id === existing!.id)).toMatchObject({ nameEn: "Salman A.", hasIdentityNumber: true });
    expect(after.find((d) => d.nameEn === "Noura")).toMatchObject({ hasIdentityNumber: false });

    const c = await requestProfileChange(
      db(),
      s.emp,
      profileChangeInput.parse({
        section: "emergency_contacts",
        contacts: [
          { name: "Fahad", relationship: "brother", phone: "+966551112222", isPrimary: false },
          { name: "Mona", relationship: "sister", phone: "+966553334444", isPrimary: true },
        ],
      }),
    );
    const contactsInstance = (await myProfileChanges(db(), s.emp)).find((x) => x.id === c.eventId)!.workflowInstanceId!;
    // Rejected: nothing changes.
    const [task] = await openTasksOf(s, contactsInstance);
    await decideTask(db(), s.hr, { taskId: task!.id, decision: "rejected", comment: "Use the full number" });
    expect((await getEmployeeRelations(db(), s.owner, s.employeeId)).contacts).toHaveLength(0);
    expect((await myProfileChanges(db(), s.emp)).find((x) => x.id === c.eventId)?.status).toBe("rejected");
  });
});

describe("announcements (MODULES M)", () => {
  it("reaches only its audience while live, records acknowledgements and notifies once", async () => {
    const base = { bodyAr: "نص", bodyEn: "Text", expiresAt: "" };
    const opsOnly = await createAnnouncement(
      db(),
      s.hr,
      announcementCreateInput.parse({
        ...base,
        titleAr: "للعمليات",
        titleEn: "For Operations",
        audienceKind: "department",
        audienceIds: [s.opsId],
        publishAt: riyadh(),
        requiresAck: "on",
      }),
    );
    const managers = await createAnnouncement(
      db(),
      s.hr,
      announcementCreateInput.parse({
        ...base,
        titleAr: "للمديرين",
        titleEn: "For managers",
        audienceKind: "role",
        audienceIds: [s.t.roles.manager],
        publishAt: riyadh(),
      }),
    );
    const later = await createAnnouncement(
      db(),
      s.hr,
      announcementCreateInput.parse({
        ...base,
        titleAr: "لاحقًا",
        titleEn: "Later",
        audienceKind: "tenant",
        publishAt: riyadh(120),
      }),
    );
    const ids = async (ctx: TenantContext) => (await myAnnouncements(db(), ctx)).map((a) => a.id);
    expect(await ids(s.emp)).toEqual(expect.arrayContaining([opsOnly.id]));
    expect(await ids(s.emp)).not.toContain(managers.id);
    expect(await ids(s.manager)).toEqual(expect.arrayContaining([opsOnly.id, managers.id]));
    expect(await ids(s.outsider)).not.toContain(opsOnly.id);
    for (const ctx of [s.emp, s.manager, s.outsider]) expect(await ids(ctx)).not.toContain(later.id);

    await acknowledgeAnnouncement(db(), s.emp, opsOnly.id);
    await acknowledgeAnnouncement(db(), s.emp, opsOnly.id);
    await expectCode(acknowledgeAnnouncement(db(), s.outsider, opsOnly.id), "NOT_FOUND");
    await expectCode(acknowledgeAnnouncement(db(), s.manager, managers.id), "BUSINESS_RULE");
    expect((await myAnnouncements(db(), s.emp)).find((a) => a.id === opsOnly.id)?.acked).toBe(true);
    expect((await getAnnouncement(db(), s.hr, opsOnly.id)).acks.map((a) => a.name)).toEqual(["Employee"]);

    // Another tenant's department is not an audience; members can't manage announcements.
    const other = await createTenant();
    const otherOwner = await ownerContext(other);
    const { companyId: otherCompany } = await saveCompany(db(), otherOwner, companyData());
    const { departmentId: foreignDept } = await saveDepartment(db(), otherOwner, {
      companyId: otherCompany,
      parentId: null,
      code: "X",
      nameAr: "س",
      nameEn: "X",
    });
    await expectCode(
      createAnnouncement(
        db(),
        s.hr,
        announcementCreateInput.parse({
          ...base,
          titleAr: "س",
          titleEn: "X",
          audienceKind: "department",
          audienceIds: [foreignDept],
          publishAt: riyadh(),
        }),
      ),
      "VALIDATION",
    );
    await expectCode(getAnnouncement(db(), s.emp, opsOnly.id), "FORBIDDEN");

    // The worker notifies the audience of what is published, once; the future one waits.
    await publishAnnouncements(platformClient());
    await publishAnnouncements(platformClient());
    const notes = await asOwner(s, (tx) =>
      tx.notification.findMany({
        where: { tenantId: s.t.tenantId, eventCode: "engagement.announcement" },
        select: { entityId: true, recipientMembershipId: true },
      }),
    );
    const to = (id: string) =>
      notes
        .filter((n) => n.entityId === id)
        .map((n) => n.recipientMembershipId)
        .sort();
    expect(to(opsOnly.id)).toEqual([s.emp.membershipId, s.manager.membershipId].sort());
    expect(to(managers.id)).toEqual([s.manager.membershipId]);
    expect(to(later.id)).toEqual([]);

    await deleteAnnouncement(db(), s.hr, opsOnly.id);
    expect(await ids(s.emp)).not.toContain(opsOnly.id);
  });
});

describe("manager portal (MODULES N)", () => {
  it("shows the reporting line only (AC) and approves several requests on their own (D67)", async () => {
    const dash = await teamDashboard(db(), s.manager);
    expect(dash.size).toBe(1);
    const report = await teamReport(db(), s.manager, { from: addDays(today(), -30), to: today() });
    expect(report.rows.map((r) => r.employeeId)).toEqual([s.employeeId]);
    await expectCode(teamDashboard(db(), s.outsider), "FORBIDDEN");
    // HR sees everyone elsewhere, but their own team is empty.
    const hrTeam = await teamDashboard(db(), s.owner);
    expect(hrTeam.size).toBe(0);

    const { id: leaveTypeId } = await createLeaveType(db(), s.owner, {
      companyId: s.companyId,
      code: "TEAMTEST",
      category: "custom",
      nameAr: "اختبار",
      nameEn: "Test",
      unit: "day",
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
    });
    await adjustLeaveBalance(db(), s.owner, {
      employeeId: s.employeeId,
      leaveTypeId,
      amount: 10,
      date: null,
      note: "start",
    });
    const leave = (start: string) =>
      submitLeaveRequest(
        db(),
        s.emp,
        leaveRequestInput.parse({ leaveTypeId, startDate: start, endDate: start, startHalf: false, endHalf: false }),
      );
    const a = await leave(addDays(today(), 3));
    const b = await leave(addDays(today(), 5));
    const tasks = await asOwner(s, (tx) =>
      tx.workflowTask.findMany({
        where: { tenantId: s.t.tenantId, assigneeMembershipId: s.manager.membershipId, status: "open" },
        select: { id: true },
      }),
    );
    expect(tasks).toHaveLength(2);

    const missing = "019b0000-0000-7000-8000-000000000000";
    const result = await bulkApprove(db(), s.manager, [...tasks.map((x) => x.id), missing]);
    expect(result.approved.sort()).toEqual(tasks.map((x) => x.id).sort());
    expect(result.failed).toEqual([{ taskId: missing, key: "errors.notFound" }]);
    const decided = await asOwner(s, (tx) =>
      tx.workflowTask.findMany({ where: { tenantId: s.t.tenantId, id: { in: tasks.map((x) => x.id) } } }),
    );
    expect(decided.map((x) => x.outcome)).toEqual(["approved", "approved"]);
    for (const r of [a, b]) expect((await getLeaveRequest(db(), s.emp, r.requestId)).status).toBe("approved");
    // The manager now sees their report's approved leave coming up.
    expect((await teamDashboard(db(), s.manager)).upcomingLeave.map((l) => l.employeeId)).toContain(s.employeeId);

    // An HR request can't be approved in bulk; it stays open.
    const general = (await listHrRequestTypes(db(), s.hr, s.companyId)).find((x) => x.code === "general_request")!;
    const g = await submitHrRequest(db(), s.emp, { typeId: general.id, answers: { details: "Bulk?" } });
    const [hrTask] = await openTasksOf(s, (await getHrRequest(db(), s.emp, g.requestId)).workflowInstanceId!);
    const refused = await bulkApprove(db(), s.hr, [hrTask!.id]);
    expect(refused).toEqual({ approved: [], failed: [{ taskId: hrTask!.id, key: "errors.workflow.notBulk" }] });
    expect(await openTasksOf(s, (await getHrRequest(db(), s.emp, g.requestId)).workflowInstanceId!)).toHaveLength(1);
  });
});
