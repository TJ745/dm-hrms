// Phase 8 worker jobs (MODULES F AC2, MODULES E states) against the real database, with
// employees and documents made through the app's own DAL. The jobs run as the platform role,
// as in the worker. Reminders run for this suite's tenant only, with a fake clock; the status
// sync runs with the real clock, so it leaves other suites' tenants as their dates say.
import { addDays } from "@dmhr/business-logic";
import { withTenant } from "@dmhr/database";
import { contractInput, hireInput } from "@dmhr/validation";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import { listDocumentCategories } from "@/server/dal/documents";
import { hireEmployee, renewContract } from "@/server/dal/employees/employees";
import { saveBranch } from "@/server/dal/organization/branches";
import { saveCompany } from "@/server/dal/organization/companies";
import { saveDepartment } from "@/server/dal/organization/structure";
import { type ReminderSummary, remindTenant } from "../../../worker/src/employees/reminders";
import { syncEmployeeStatuses } from "../../../worker/src/employees/status";
import {
  APP_URL,
  type TestTenant,
  addMember,
  closeClients,
  contextFor,
  createTenant,
  db,
  ownerContext,
  platformClient,
} from "./fixtures";

afterAll(closeClients);

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
/** 09:00 in Riyadh on the given day: the job's "now". */
const at = (day: string) => new Date(`${day}T09:00:00+03:00`);
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const NO_ADDRESS = { street: null, building: null, district: null, city: "Riyadh", postalCode: null };

let t: TestTenant;
let owner: TenantContext;
let employeeId: string;
let managerEmployeeId: string;
let place: { companyId: string; branchId: string; departmentId: string };
const members: Record<"officer" | "payroll" | "manager" | "self", string> = {
  officer: "",
  payroll: "",
  manager: "",
  self: "",
};

const asOwner = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
  withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, fn);

async function remind(on: string): Promise<ReminderSummary> {
  const summary: ReminderSummary = { tenants: 0, documents: 0, probations: 0, notifications: 0 };
  const tenant = { id: t.tenantId, slug: t.slug, defaultLocale: "ar" };
  await remindTenant(platformClient(), tenant, APP_URL, at(on), summary);
  return summary;
}

/** Notifications about an entity, as [recipient, event, days] sorted for comparison. */
async function notified(entityId: string) {
  const rows = await asOwner((tx) =>
    tx.notification.findMany({ where: { tenantId: t.tenantId, entityId }, orderBy: { id: "asc" } }),
  );
  return rows.map((n) => ({
    to: n.recipientMembershipId,
    event: n.eventCode,
    days: (n.params as { days: number }).days,
    link: n.linkPath,
  }));
}

beforeAll(async () => {
  t = await createTenant();
  owner = await ownerContext(t);
  const { companyId } = await saveCompany(db(), owner, {
    nameAr: "شركة التذكير",
    nameEn: "Reminders Co",
    crNumber: `30${String(Date.now() % 100_000_000).padStart(8, "0")}`,
    vatNumber: null,
    address: NO_ADDRESS,
    timezone: "Asia/Riyadh",
    workWeek: [0, 1, 2, 3, 4],
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: "R",
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
  });
  const { branchId } = await saveBranch(db(), owner, {
    companyId,
    code: "RUH",
    nameAr: "الرياض",
    nameEn: "Riyadh",
    timezone: null,
    address: NO_ADDRESS,
    workCalendarId: null,
  });
  const { departmentId } = await saveDepartment(db(), owner, {
    companyId,
    parentId: null,
    code: "OPS",
    nameAr: "العمليات",
    nameEn: "Operations",
  });
  place = { companyId, branchId, departmentId };
  const person = (n: number, over: Record<string, unknown> = {}) =>
    hireInput.parse({
      firstNameAr: "سارة",
      familyNameAr: `التذكير${n}`,
      firstNameEn: "Sara",
      familyNameEn: `Reminder${n}`,
      gender: "female",
      nationality: "SA",
      address: {},
      companyId,
      branchId,
      departmentId,
      hireDate: addDays(today(), -30),
      ...over,
    });
  managerEmployeeId = (await hireEmployee(db(), owner, person(1))).employeeId;
  // Probation ends 14 days from today: 45 days from a hire 30 days ago.
  employeeId = (await hireEmployee(db(), owner, person(2, { managerEmployeeId, probationDays: 45 }))).employeeId;

  const officer = await addMember(t, ["hr_officer"], { name: "HR Officer" });
  const payroll = await addMember(t, ["payroll_officer"], { name: "Payroll" });
  const manager = await addMember(t, ["manager"], { name: "Manager" });
  const self = await addMember(t, ["employee"], { name: "Employee" });
  await asOwner(async (tx) => {
    await tx.tenantMembership.update({ where: { id: manager.membershipId }, data: { employeeId: managerEmployeeId } });
    await tx.tenantMembership.update({ where: { id: self.membershipId }, data: { employeeId } });
  });
  Object.assign(members, {
    officer: officer.membershipId,
    payroll: payroll.membershipId,
    manager: manager.membershipId,
    self: self.membershipId,
  });
});

describe("document expiry reminders (MODULES F AC2)", () => {
  /** A document with an expiry, inserted as an upload would leave it (the file isn't read). */
  async function documentWith(code: string, expiry: string): Promise<string> {
    const category = (await listDocumentCategories(db(), owner)).find((c) => c.code === code)!;
    return asOwner(async (tx) => {
      const doc = await tx.document.create({
        data: {
          tenantId: t.tenantId,
          ownerType: "employee",
          employeeId,
          categoryId: category.id,
          title: code,
          expiryDate: day(expiry),
        },
      });
      return doc.id;
    });
  }

  it("sends the most urgent due reminder once, to those who may see the document, even if the job runs twice", async () => {
    const offsets = (await listDocumentCategories(db(), owner)).find(
      (c) => c.code === "driving_licence",
    )!.reminderOffsets;
    expect(offsets).toEqual([60, 30, 7]);
    const expiry = addDays(today(), 30);
    const licence = await documentWith("driving_licence", expiry);
    const identity = await documentWith("national_id", expiry);

    // Two runs at once: the reminder log's unique key lets only one of them send.
    const [a, b] = await Promise.all([remind(today()), remind(today())]);
    expect(a.documents + b.documents).toBe(2);
    await remind(today());

    // 60 and 30 are both due; only the 30-day reminder is sent, and both are recorded.
    const logged = await asOwner((tx) =>
      tx.documentReminderLog.findMany({ where: { tenantId: t.tenantId, documentId: licence } }),
    );
    expect(logged.map((r) => r.offsetDays).sort((x, y) => x - y)).toEqual([30, 60]);

    const licenceTo = await notified(licence);
    expect(licenceTo.every((n) => n.event === "documents.expiring" && n.days === 30)).toBe(true);
    const recipients = new Set(licenceTo.map((n) => n.to));
    expect(licenceTo).toHaveLength(recipients.size); // one each
    expect(recipients).toEqual(
      new Set([owner.membershipId, members.officer, members.payroll, members.manager, members.self]),
    );
    expect(licenceTo.find((n) => n.to === members.self)!.link).toBe("/me/documents");
    expect(licenceTo.find((n) => n.to === members.officer)!.link).toBe(`/employees/${employeeId}/documents`);

    // Identity documents need document.identity.view: the payroll officer's template hasn't it.
    const identityTo = new Set((await notified(identity)).map((n) => n.to));
    expect(identityTo).toEqual(new Set([owner.membershipId, members.officer, members.manager, members.self]));

    // Each in-app notification has its email, in the recipient's language, with a link.
    const emails = await platformClient().outboxEvent.findMany({
      where: { tenantId: t.tenantId, type: "email.send" },
    });
    const expiring = emails.filter((e) => (e.payload as { template: string }).template === "document_expiring");
    expect(expiring).toHaveLength(licenceTo.length + identityTo.size);

    // Nothing new until the next offset; then that one, once.
    expect((await remind(addDays(today(), 1))).notifications).toBe(0);
    const week = addDays(expiry, -7);
    const before = (await notified(licence)).length;
    await remind(week);
    await remind(week);
    const after = await notified(licence);
    expect(after.length - before).toBe(recipients.size);
    expect(after.slice(before).every((n) => n.days === 7)).toBe(true);
  });

  it("tells of an expired document once, without a burst of the missed reminders", async () => {
    const expired = await documentWith("driving_licence", addDays(today(), -1));
    await remind(today());
    await remind(today());
    const sent = await notified(expired);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((n) => n.event === "documents.expired" && n.days === 1)).toBe(true);
    expect(new Set(sent.map((n) => n.to)).size).toBe(sent.length);
    const logged = await asOwner((tx) =>
      tx.documentReminderLog.count({ where: { tenantId: t.tenantId, documentId: expired } }),
    );
    expect(logged).toBe(4); // 60, 30, 7 and the expiry day, all recorded
  });
});

describe("probation reminders (MODULES E)", () => {
  it("reminds HR and the manager 14 days before the end and on the last day, once each", async () => {
    const period = await asOwner((tx) =>
      tx.employmentPeriod.findFirstOrThrow({ where: { tenantId: t.tenantId, employeeId } }),
    );
    const end = period.probationEndDate!.toISOString().slice(0, 10);
    expect(end).toBe(addDays(today(), 14));

    await remind(today());
    await remind(today());
    const first = (await notified(employeeId)).filter((n) => n.event === "employees.probationEnding");
    const to = new Set(first.map((n) => n.to));
    expect(first).toHaveLength(to.size);
    // HR who may manage the lifecycle, and the manager; not the employee, not payroll.
    expect(to).toEqual(new Set([owner.membershipId, members.officer, members.manager]));
    expect(first.every((n) => n.days === 14 && n.link === `/employees/${employeeId}/employment`)).toBe(true);

    expect((await remind(addDays(today(), 7))).probations).toBe(0);
    await remind(end);
    await remind(end);
    const all = (await notified(employeeId)).filter((n) => n.event === "employees.probationEnding");
    expect(all).toHaveLength(to.size * 2);
    expect(all.slice(to.size).every((n) => n.days === 0)).toBe(true);
  });
});

describe('contract expiry (MODULES R "contract expiring")', () => {
  it("mirrors a fixed-term contract's end as a document that follows renewals and stops when open-ended", async () => {
    const end = addDays(today(), 30);
    const { employeeId: fixed } = await hireEmployee(
      db(),
      owner,
      hireInput.parse({
        firstNameAr: "عقد",
        familyNameAr: "محدد",
        firstNameEn: "Fixed",
        familyNameEn: "Term",
        gender: "male",
        nationality: "SA",
        address: {},
        ...place,
        managerEmployeeId,
        hireDate: addDays(today(), -30),
        contractType: "fixed_term",
        contractEndDate: end,
      }),
    );
    const mirrored = async () => {
      const contract = await asOwner((tx) =>
        tx.contract.findFirstOrThrow({ where: { tenantId: t.tenantId, employeeId: fixed, status: "active" } }),
      );
      expect(contract.documentId).not.toBeNull();
      return asOwner((tx) =>
        tx.document.findUniqueOrThrow({ where: { id: contract.documentId! }, include: { category: true } }),
      );
    };
    const doc = await mirrored();
    expect(doc.category.presetCode).toBe("sa.contract");
    expect(doc.expiryDate!.toISOString().slice(0, 10)).toBe(end);

    // The contract category is confidential: HR without that permission isn't told.
    await remind(today());
    const to = new Set((await notified(doc.id)).map((n) => n.to));
    expect(to).toEqual(new Set([owner.membershipId, members.manager]));

    // A renewal moves the same document's expiry; an open-ended contract clears it.
    const later = addDays(today(), 400);
    await renewContract(
      db(),
      owner,
      contractInput.parse({
        employeeId: fixed,
        startDate: addDays(end, 1),
        contractType: "fixed_term",
        contractEndDate: later,
      }),
    );
    const renewed = await mirrored();
    expect(renewed.id).toBe(doc.id);
    expect(renewed.expiryDate!.toISOString().slice(0, 10)).toBe(later);
    await renewContract(
      db(),
      owner,
      contractInput.parse({ employeeId: fixed, startDate: addDays(later, 1), contractType: "open_ended" }),
    );
    const open = await asOwner((tx) => tx.document.findUniqueOrThrow({ where: { id: doc.id } }));
    expect(open.expiryDate).toBeNull();
  });
});

describe("employee status sync (MODULES E states)", () => {
  it("moves statuses to what the dates say, and changes nothing on a second run", async () => {
    const ctx = await contextFor(t.owner.id, t.slug);
    // A hire that started yesterday but is still stored as pre-boarding (the job hadn't run).
    const { employeeId: started } = await hireEmployee(
      db(),
      ctx,
      hireInput.parse({
        firstNameAr: "خالد",
        familyNameAr: "الحالة",
        firstNameEn: "Khalid",
        familyNameEn: "Status",
        gender: "male",
        nationality: "SA",
        address: {},
        ...(await asOwner((tx) =>
          tx.employmentRecord.findFirstOrThrow({
            where: { tenantId: t.tenantId, employeeId },
            select: { companyId: true, branchId: true, departmentId: true },
          }),
        )),
        hireDate: addDays(today(), -1),
      }),
    );
    await platformClient().employee.update({ where: { id: started }, data: { status: "pre_boarding" } });
    // An exit that took effect yesterday, still stored as on notice.
    await asOwner((tx) =>
      tx.employmentPeriod.updateMany({
        where: { tenantId: t.tenantId, employeeId: managerEmployeeId },
        data: {
          noticeGivenOn: day(addDays(today(), -10)),
          lastWorkingDay: day(addDays(today(), -2)),
          exitDate: day(addDays(today(), -2)),
          exitType: "resignation",
          exitReason: "Moving",
        },
      }),
    );
    await platformClient().employee.update({ where: { id: managerEmployeeId }, data: { status: "on_notice" } });

    await syncEmployeeStatuses(platformClient());
    const status = async (id: string) =>
      await platformClient().employee.findUniqueOrThrow({ where: { id }, select: { status: true, version: true } });
    const s1 = await status(started);
    const s2 = await status(managerEmployeeId);
    expect(s1.status).toBe("probation");
    expect(s2.status).toBe("exited");
    expect((await status(employeeId)).status).toBe("probation");

    await syncEmployeeStatuses(platformClient());
    expect((await status(started)).version).toBe(s1.version);
    expect((await status(managerEmployeeId)).version).toBe(s2.version);
  });
});
