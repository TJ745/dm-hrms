// Phase 10: leave (MODULES I) against the real database: the Saudi presets (D54), accrual and
// year end through the daily job (LV-01, LV-02, LV-04), counting working days (AC2), the
// concurrency-safe balance check (AC3), one or two approval steps (MODULES O AC1), withdrawing,
// cancelling and cutting leave short (D53), sick-pay tiers, the probation extension, and
// overtime taken as time off (D52).
import { runLeaveDay } from "@dmhr/attendance";
import { addDays } from "@dmhr/business-logic";
import { type Tx, withTenant } from "@dmhr/database";
import {
  type CompanyInput,
  type HireInput,
  type LeaveRequestInput,
  hireInput,
  leaveRequestInput,
} from "@dmhr/validation";
import { afterAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import "@/server/dal/subjects";
import { requestOvertime } from "@/server/dal/attendance/overtime";
import { assignSchedule } from "@/server/dal/attendance/schedules";
import { createShift } from "@/server/dal/attendance/shifts";
import { hireEmployee } from "@/server/dal/employees/employees";
import { adjustLeaveBalance, leaveBalances, projectedBalance } from "@/server/dal/leave/balances";
import { assignLeavePolicy, createLeavePolicy } from "@/server/dal/leave/policies";
import {
  changeStartedLeave,
  requestLeaveCancellation,
  submitLeaveRequest,
  withdrawLeaveRequest,
} from "@/server/dal/leave/requests";
import { createLeaveType, listLeaveTypes, updateLeaveType } from "@/server/dal/leave/types";
import { getLeaveRequest } from "@/server/dal/leave/views";
import { saveBranch } from "@/server/dal/organization/branches";
import { saveHoliday } from "@/server/dal/organization/calendars";
import { saveCompany } from "@/server/dal/organization/companies";
import { saveDepartment } from "@/server/dal/organization/structure";
import { decideTask } from "@/server/dal/workflow";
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
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
/** The first date on or after `from` that falls on `day` (0 = Sunday). */
const nextWeekday = (from: string, day: number) => addDays(from, (day - weekday(from) + 7) % 7);

let seq = 0;
function companyData(workWeek: number[]): CompanyInput {
  seq += 1;
  const n = String(Date.now() % 1_000_000).padStart(6, "0");
  return {
    nameAr: "شركة الإجازات",
    nameEn: `Leave Co ${seq}`,
    crNumber: `31${n}${String(seq).padStart(2, "0")}`,
    vatNumber: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    timezone: TZ,
    workWeek,
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: `L${seq}`,
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
  };
}

type Setup = {
  t: TestTenant;
  owner: TenantContext;
  hr: TenantContext;
  emp: TenantContext;
  companyId: string;
  branchId: string;
  departmentId: string;
  employeeId: string;
  approvers: Map<string, TenantContext>;
};

let person = 0;
function hireData(
  s: { companyId: string; branchId: string; departmentId: string },
  over: Partial<HireInput> = {},
): HireInput {
  person += 1;
  return hireInput.parse({
    firstNameAr: "سارة",
    familyNameAr: `الإجازة${person}`,
    firstNameEn: "Sara",
    familyNameEn: `Leave${person}`,
    gender: "female",
    nationality: "SA",
    address: {},
    companyId: s.companyId,
    branchId: s.branchId,
    departmentId: s.departmentId,
    hireDate: addDays(today(), -400),
    ...over,
  });
}

/**
 * A company with the given work week (default: every day), one branch and department, an
 * employee with a member account (hired 400 days ago unless said otherwise) and an HR admin.
 * Nobody manages the employee, so the manager step falls back to HR admins (D51).
 */
async function setup(opts: { workWeek?: number[]; hire?: Partial<HireInput> } = {}): Promise<Setup> {
  const t = await createTenant();
  const owner = await ownerContext(t);
  const { companyId } = await saveCompany(db(), owner, companyData(opts.workWeek ?? [0, 1, 2, 3, 4, 5, 6]));
  const { branchId } = await saveBranch(db(), owner, {
    companyId,
    code: "HQ",
    nameAr: "المقر",
    nameEn: "HQ",
    timezone: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    workCalendarId: null,
  });
  const { departmentId } = await saveDepartment(db(), owner, {
    companyId,
    parentId: null,
    code: "OPS",
    nameAr: "العمليات",
    nameEn: "Ops",
  });
  const { employeeId } = await hireEmployee(db(), owner, hireData({ companyId, branchId, departmentId }, opts.hire));
  const member = await addMember(t, ["employee"], { name: "Employee" });
  await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
    tx.tenantMembership.update({ where: { id: member.membershipId }, data: { employeeId } }),
  );
  const emp = await contextFor(member.userId, t.slug);
  const hrMember = await addMember(t, ["hr_admin"], { name: "HR Admin" });
  const hr = await contextFor(hrMember.userId, t.slug);
  return {
    t,
    owner,
    hr,
    emp,
    companyId,
    branchId,
    departmentId,
    employeeId,
    approvers: new Map([
      [hrMember.membershipId, hr],
      [owner.membershipId, owner],
    ]),
  };
}

const asOwner = <T>(s: Setup, fn: (tx: Tx) => Promise<T>) =>
  withTenant(db(), { tenantId: s.t.tenantId, userId: s.t.owner.id }, fn);

async function typeId(s: Setup, code: string): Promise<string> {
  const types = await listLeaveTypes(db(), s.hr, { companyId: s.companyId });
  return types.find((t) => t.code === code)!.id;
}

const request = (over: Partial<LeaveRequestInput> & { leaveTypeId: string; startDate: string; endDate: string }) =>
  leaveRequestInput.parse({ startHalf: false, endHalf: false, ...over });

/** Approves every open task of a workflow instance, as whoever it is assigned to. */
async function approveAll(s: Setup, instanceId: string): Promise<number> {
  let decided = 0;
  for (let i = 0; i < 10; i++) {
    const tasks = await asOwner(s, (tx) =>
      tx.workflowTask.findMany({ where: { tenantId: s.t.tenantId, instanceId, status: "open" } }),
    );
    if (tasks.length === 0) return decided;
    for (const task of tasks) {
      const ctx = s.approvers.get(task.assigneeMembershipId!);
      if (!ctx) throw new Error("a task went to an unexpected approver");
      await decideTask(db(), ctx, { taskId: task.id, decision: "approved" });
      decided += 1;
    }
  }
  return decided;
}

async function instanceOf(s: Setup, requestId: string): Promise<string> {
  const r = await asOwner(s, (tx) => tx.leaveRequest.findFirstOrThrow({ where: { id: requestId } }));
  return r.workflowInstanceId!;
}

async function ledger(s: Setup, leaveTypeId: string) {
  const rows = await asOwner(s, (tx) =>
    tx.leaveLedgerEntry.findMany({
      where: { tenantId: s.t.tenantId, employeeId: s.employeeId, leaveTypeId },
      orderBy: [{ entryDate: "asc" }, { createdAt: "asc" }],
    }),
  );
  return rows.map((r) => ({
    kind: r.kind,
    amount: r.amount.toFixed(4),
    year: r.leaveYearStart.toISOString().slice(0, 10),
    date: r.entryDate.toISOString().slice(0, 10),
  }));
}

async function balanceRow(s: Setup, leaveTypeId: string, yearStart: string) {
  return asOwner(s, (tx) =>
    tx.leaveBalance.findFirst({
      where: {
        tenantId: s.t.tenantId,
        employeeId: s.employeeId,
        leaveTypeId,
        leaveYearStart: new Date(`${yearStart}T00:00:00Z`),
      },
    }),
  );
}

/** A day-based leave type with a balance and no policy: what the tests put in is all there is. */
async function plainBalanceType(s: Setup, code = "TEST"): Promise<string> {
  const { id } = await createLeaveType(db(), s.hr, {
    companyId: s.companyId,
    code,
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
  return id;
}

/** A policy of the ANNUAL type for the one employee, from `from`. */
async function employeePolicy(
  s: Setup,
  code: string,
  from: string,
  over: Partial<Parameters<typeof createLeavePolicy>[2]> = {},
) {
  const annual = await typeId(s, "ANNUAL");
  const { id: policyId } = await createLeavePolicy(db(), s.hr, {
    companyId: s.companyId,
    leaveTypeId: annual,
    code,
    nameAr: "سياسة",
    nameEn: "Policy",
    effectiveFrom: from,
    accrualMethod: "monthly",
    steps: [
      { afterYears: 0, days: 21 },
      { afterYears: 5, days: 30 },
    ],
    carryForwardCap: null,
    carryExpiryMonths: null,
    excessAction: "expire",
    encashmentAllowed: true,
    ...over,
  });
  await assignLeavePolicy(db(), s.hr, {
    policyId,
    targetType: "employee",
    targetId: s.employeeId,
    priority: 0,
    effectiveFrom: from,
    effectiveTo: null,
  });
  return annual;
}

describe("presets (D54)", () => {
  it("gives a new company every Saudi leave type and the standard annual policy from today", async () => {
    const s = await setup();
    const types = await listLeaveTypes(db(), s.hr, { companyId: s.companyId });
    expect(types.map((t) => t.code).sort()).toEqual(
      [
        "ANNUAL",
        "BEREAVEMENT",
        "COMP",
        "EMERGENCY",
        "EXAM",
        "HAJJ",
        "IDDAH",
        "MARRIAGE",
        "MATERNITY",
        "PATERNITY",
        "SICK",
        "UNPAID",
      ].sort(),
    );
    const byCode = new Map(types.map((t) => [t.code, t]));
    expect(byCode.get("IDDAH")).toMatchObject({ active: false, maxPerRequest: null, gender: "female" });
    expect(byCode.get("PATERNITY")).toMatchObject({ maxPerRequest: 3, gender: "male" });
    expect(byCode.get("SICK")).toMatchObject({
      tiers: [
        { days: 30, percent: 100 },
        { days: 60, percent: 75 },
        { days: 30, percent: 0 },
      ],
      tierYearBasis: "rolling",
      allowAdvance: false,
    });
    expect(byCode.get("COMP")).toMatchObject({ unit: "hour", usesBalance: true });
    const policies = await asOwner(s, (tx) =>
      tx.leavePolicy.findMany({ where: { companyId: s.companyId }, include: { versions: true, assignments: true } }),
    );
    expect(policies).toHaveLength(1);
    expect(policies[0]).toMatchObject({ code: "ANNUAL-STD", leaveTypeId: byCode.get("ANNUAL")!.id });
    expect(policies[0]!.versions[0]!.effectiveFrom.toISOString().slice(0, 10)).toBe(today());
    expect(policies[0]!.assignments[0]).toMatchObject({ targetType: "company" });
  });
});

describe("accrual and year end through the daily job (CALCULATIONS §6.1–6.2)", () => {
  it("LV-01: the step-up month accrues 2.2823 days, split between the two service years", async () => {
    const s = await setup({ hire: { hireDate: "2021-01-10" } });
    const annual = await employeePolicy(s, "LV01", "2026-01-01");
    const run = await runLeaveDay(platformClient(), s.t.tenantId, "2026-02-01");
    expect(run.failed).toBe(0);
    const entries = (await ledger(s, annual)).filter((e) => e.kind === "accrual");
    expect(entries).toEqual([
      { kind: "accrual", amount: "0.5081", year: "2025-01-10", date: "2026-01-31" },
      { kind: "accrual", amount: "1.7742", year: "2026-01-10", date: "2026-01-31" },
    ]);
    // 0.5081 + 1.7742 = 2.2823 (LV-01). Running again posts nothing twice.
    await runLeaveDay(platformClient(), s.t.tenantId, "2026-02-01");
    expect((await ledger(s, annual)).filter((e) => e.kind === "accrual")).toHaveLength(2);
    // The 2025 service year ended on 9 January: the job closed it and carried its days forward.
    expect(await balanceRow(s, annual, "2025-01-10")).toMatchObject({ closed: true });
    expect((await balanceRow(s, annual, "2026-01-10"))!.balance.toFixed(4)).toBe("2.2823");
  });

  it("LV-02: a joiner on 16 March accrues 0.9032 days for March", async () => {
    const s = await setup({ hire: { hireDate: "2026-03-16" } });
    const annual = await employeePolicy(s, "LV02", "2026-03-01");
    await runLeaveDay(platformClient(), s.t.tenantId, "2026-04-01");
    expect((await ledger(s, annual)).filter((e) => e.kind === "accrual")).toEqual([
      { kind: "accrual", amount: "0.9032", year: "2026-03-16", date: "2026-03-31" },
    ]);
  });

  it("LV-04: 12.5 days left, a cap of 10 → carry-forward 10.0000 and expiry −2.5000", async () => {
    const s = await setup({ hire: { hireDate: "2024-01-01" } });
    const annual = await employeePolicy(s, "LV04", "2024-01-01", {
      accrualMethod: "none",
      steps: [{ afterYears: 0, days: 21 }],
      carryForwardCap: 10,
      excessAction: "expire",
    });
    await adjustLeaveBalance(db(), s.hr, {
      employeeId: s.employeeId,
      leaveTypeId: annual,
      amount: 12.5,
      date: "2025-06-01",
      note: "LV-04",
    });
    const run = await runLeaveDay(platformClient(), s.t.tenantId, "2026-01-02");
    expect(run).toMatchObject({ closed: 1, failed: 0 });
    const entries = await ledger(s, annual);
    expect(entries).toEqual(
      expect.arrayContaining([
        { kind: "carry_forward", amount: "-10.0000", year: "2025-01-01", date: "2025-12-31" },
        { kind: "expiry", amount: "-2.5000", year: "2025-01-01", date: "2025-12-31" },
        { kind: "carry_forward", amount: "10.0000", year: "2026-01-01", date: "2026-01-01" },
      ]),
    );
    expect(await balanceRow(s, annual, "2025-01-01")).toMatchObject({ closed: true });
    expect((await balanceRow(s, annual, "2025-01-01"))!.balance.toFixed(4)).toBe("0.0000");
    expect((await balanceRow(s, annual, "2026-01-01"))!.balance.toFixed(4)).toBe("10.0000");
    // The ledger can't be edited: corrections are new entries.
    await expect(
      withTenant(platformClient(), { tenantId: s.t.tenantId, userId: s.t.owner.id }, (tx) =>
        tx.leaveLedgerEntry.updateMany({ where: { leaveTypeId: annual }, data: { note: "x" } }),
      ),
    ).rejects.toThrow();
  });
});

describe("requests (MODULES I AC2, AC3; MODULES O AC1)", () => {
  it("AC2: 5 working days across a weekend and a public holiday deduct only those days; one approval step", async () => {
    // Sunday to Thursday is the work week; the Tuesday is a public holiday.
    const s = await setup({ workWeek: [0, 1, 2, 3, 4] });
    const annual = await typeId(s, "ANNUAL");
    const monday = nextWeekday(addDays(today(), 14), 1);
    const calendar = await asOwner(s, (tx) =>
      tx.workCalendar.findFirstOrThrow({ where: { companyId: s.companyId, isDefault: true } }),
    );
    await saveHoliday(db(), s.owner, {
      workCalendarId: calendar.id,
      dateFrom: addDays(monday, 1),
      dateTo: addDays(monday, 1),
      nameAr: "عطلة",
      nameEn: "Holiday",
      kind: "public",
    });
    await adjustLeaveBalance(db(), s.hr, {
      employeeId: s.employeeId,
      leaveTypeId: annual,
      amount: 10,
      date: null,
      note: "start",
    });
    // Monday to the next Monday: Mon, (Tue holiday), Wed, Thu, (Fri, Sat), Sun, Mon.
    const r = await submitLeaveRequest(
      db(),
      s.emp,
      request({ leaveTypeId: annual, startDate: monday, endDate: addDays(monday, 7) }),
    );
    expect(r).toMatchObject({ status: "pending", amount: 5 });
    const detail = await getLeaveRequest(db(), s.emp, r.requestId);
    expect(detail.days.map((d) => d.date)).toEqual([
      monday,
      addDays(monday, 2),
      addDays(monday, 3),
      addDays(monday, 6),
      addDays(monday, 7),
    ]);
    const instanceId = await instanceOf(s, r.requestId);
    expect(await approveAll(s, instanceId)).toBe(1);
    const usage = (await ledger(s, annual)).filter((e) => e.kind === "usage");
    expect(usage.map((u) => u.amount)).toEqual(["-5.0000"]);
    const after = await getLeaveRequest(db(), s.emp, r.requestId);
    expect(after.status).toBe("approved");
    expect(after.days.every((d) => d.payPercent === 100)).toBe(true);
  });

  it("MODULES O AC1: more than 5 days goes to the manager, then HR", async () => {
    const s = await setup();
    const annual = await typeId(s, "ANNUAL");
    await adjustLeaveBalance(db(), s.hr, {
      employeeId: s.employeeId,
      leaveTypeId: annual,
      amount: 10,
      date: null,
      note: "start",
    });
    const start = addDays(today(), 20);
    const r = await submitLeaveRequest(
      db(),
      s.emp,
      request({ leaveTypeId: annual, startDate: start, endDate: addDays(start, 5) }),
    );
    expect(r.amount).toBe(6);
    expect(await approveAll(s, await instanceOf(s, r.requestId))).toBe(2);
    expect((await getLeaveRequest(db(), s.emp, r.requestId)).status).toBe("approved");
  });

  it("AC3: two simultaneous requests can't together take more than the balance", async () => {
    const s = await setup();
    const test = await plainBalanceType(s);
    await adjustLeaveBalance(db(), s.hr, {
      employeeId: s.employeeId,
      leaveTypeId: test,
      amount: 5,
      date: null,
      note: "start",
    });
    const a = addDays(today(), 10);
    const b = addDays(today(), 20);
    const results = await Promise.allSettled([
      submitLeaveRequest(db(), s.emp, request({ leaveTypeId: test, startDate: a, endDate: addDays(a, 2) })),
      submitLeaveRequest(db(), s.emp, request({ leaveTypeId: test, startDate: b, endDate: addDays(b, 2) })),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({ code: "BUSINESS_RULE", messageKey: "errors.leave.insufficientBalance" });
    const balances = await leaveBalances(db(), s.emp, null);
    expect(balances.find((x) => x.leaveTypeId === test)).toMatchObject({ balance: 5, pending: 3, available: 2 });
  });

  it("rejects overlaps, gender and advance rules; withdrawing releases the reserved days", async () => {
    const s = await setup();
    const test = await plainBalanceType(s);
    await adjustLeaveBalance(db(), s.hr, {
      employeeId: s.employeeId,
      leaveTypeId: test,
      amount: 5,
      date: null,
      note: "start",
    });
    const start = addDays(today(), 10);
    const r = await submitLeaveRequest(
      db(),
      s.emp,
      request({ leaveTypeId: test, startDate: start, endDate: addDays(start, 1) }),
    );
    await expectCode(
      submitLeaveRequest(
        db(),
        s.emp,
        request({ leaveTypeId: test, startDate: addDays(start, 1), endDate: addDays(start, 3) }),
      ),
      "BUSINESS_RULE",
      "errors.leave.overlap",
    );
    await expectCode(
      submitLeaveRequest(
        db(),
        s.emp,
        request({
          leaveTypeId: await typeId(s, "PATERNITY"),
          startDate: addDays(start, 5),
          endDate: addDays(start, 5),
        }),
      ),
      "BUSINESS_RULE",
      "errors.leave.notEligibleGender",
    );
    await expectCode(
      submitLeaveRequest(
        db(),
        s.emp,
        request({ leaveTypeId: await typeId(s, "SICK"), startDate: addDays(start, 5), endDate: addDays(start, 5) }),
      ),
      "VALIDATION",
    );
    expect((await balanceRow(s, test, (await yearStartOf(s, test))!))!.pending.toFixed(4)).toBe("2.0000");
    await withdrawLeaveRequest(db(), s.emp, r.requestId);
    expect((await getLeaveRequest(db(), s.emp, r.requestId)).status).toBe("cancelled");
    expect((await balanceRow(s, test, (await yearStartOf(s, test))!))!.pending.toFixed(4)).toBe("0.0000");
  });

  it("D55: the balance projected to the start date can be booked ahead", async () => {
    const s = await setup({ hire: { hireDate: addDays(today(), -10) } });
    const annual = await typeId(s, "ANNUAL");
    // Nothing posted yet; by a start 90 days ahead the standard policy accrues ~5 days.
    const start = addDays(today(), 90);
    const p = await projectedBalance(db(), s.emp, { employeeId: null, leaveTypeId: annual, date: start });
    expect(p!.available).toBeGreaterThan(4.5);
    expect(p!.available).toBeLessThan(5.5);
    const r = await submitLeaveRequest(
      db(),
      s.emp,
      request({ leaveTypeId: annual, startDate: start, endDate: addDays(start, 3) }),
    );
    expect(r.amount).toBe(4);
    await expectCode(
      submitLeaveRequest(
        db(),
        s.emp,
        request({ leaveTypeId: annual, startDate: addDays(today(), 5), endDate: addDays(today(), 6) }),
      ),
      "BUSINESS_RULE",
      "errors.leave.insufficientBalance",
    );
  });
});

async function yearStartOf(s: Setup, leaveTypeId: string): Promise<string | null> {
  const row = await asOwner(s, (tx) =>
    tx.leaveBalance.findFirst({ where: { tenantId: s.t.tenantId, employeeId: s.employeeId, leaveTypeId } }),
  );
  return row ? row.leaveYearStart.toISOString().slice(0, 10) : null;
}

describe("cancelling and changing approved leave (D53)", () => {
  it("cancels leave that hasn't started through the manager, and the days come back", async () => {
    const s = await setup();
    const test = await plainBalanceType(s);
    await adjustLeaveBalance(db(), s.hr, {
      employeeId: s.employeeId,
      leaveTypeId: test,
      amount: 5,
      date: null,
      note: "start",
    });
    const start = addDays(today(), 10);
    const r = await submitLeaveRequest(
      db(),
      s.emp,
      request({ leaveTypeId: test, startDate: start, endDate: addDays(start, 2) }),
    );
    await approveAll(s, await instanceOf(s, r.requestId));
    expect((await leaveBalances(db(), s.emp, null)).find((b) => b.leaveTypeId === test)).toMatchObject({ balance: 2 });
    const c = await requestLeaveCancellation(db(), s.emp, { requestId: r.requestId, reason: "Plans changed" });
    expect(c.status).toBe("pending");
    await expectCode(
      requestLeaveCancellation(db(), s.emp, { requestId: r.requestId, reason: "Again" }),
      "CONFLICT",
      "errors.leave.cancellationPending",
    );
    const cancellation = await asOwner(s, (tx) =>
      tx.leaveCancellation.findFirstOrThrow({ where: { id: c.cancellationId } }),
    );
    expect(await approveAll(s, cancellation.workflowInstanceId!)).toBe(1);
    expect((await getLeaveRequest(db(), s.emp, r.requestId)).status).toBe("cancelled");
    expect((await leaveBalances(db(), s.emp, null)).find((b) => b.leaveTypeId === test)).toMatchObject({ balance: 5 });
    expect((await ledger(s, test)).map((e) => `${e.kind}:${e.amount}`)).toEqual([
      "adjustment:5.0000",
      "usage:-3.0000",
      "usage_reversal:3.0000",
    ]);
  });

  it("HR cuts leave short once it has started; the employee can't", async () => {
    const s = await setup();
    const test = await plainBalanceType(s);
    await adjustLeaveBalance(db(), s.hr, {
      employeeId: s.employeeId,
      leaveTypeId: test,
      amount: 10,
      date: null,
      note: "start",
    });
    const r = await submitLeaveRequest(
      db(),
      s.emp,
      request({ leaveTypeId: test, startDate: addDays(today(), -2), endDate: addDays(today(), 4) }),
    );
    await approveAll(s, await instanceOf(s, r.requestId));
    await expectCode(
      requestLeaveCancellation(db(), s.emp, { requestId: r.requestId, reason: "x" }),
      "BUSINESS_RULE",
      "errors.leave.alreadyStarted",
    );
    await expectCode(
      changeStartedLeave(db(), s.emp, { requestId: r.requestId, lastDay: today(), reason: "back early" }),
      "FORBIDDEN",
    );
    await changeStartedLeave(db(), s.hr, { requestId: r.requestId, lastDay: today(), reason: "Came back early" });
    const after = await getLeaveRequest(db(), s.hr, r.requestId);
    expect(after).toMatchObject({
      status: "approved",
      endDate: today(),
      originalEndDate: addDays(today(), 4),
      amount: 3,
      changeReason: "Came back early",
    });
    expect(after.days).toHaveLength(3);
    expect((await leaveBalances(db(), s.emp, null)).find((b) => b.leaveTypeId === test)).toMatchObject({ balance: 7 });
  });
});

describe("sick-pay tiers and probation", () => {
  it("pays the first 30 sick days in full and the next ones at 75% (CALCULATIONS §6.3)", async () => {
    const s = await setup();
    const sick = await typeId(s, "SICK");
    const t = (await listLeaveTypes(db(), s.hr, { companyId: s.companyId })).find((x) => x.id === sick)!;
    await updateLeaveType(db(), s.hr, {
      ...t,
      leaveTypeId: sick,
      requiresAttachment: false,
      expectedVersion: t.version,
    });
    const first = await submitLeaveRequest(
      db(),
      s.emp,
      request({ leaveTypeId: sick, startDate: addDays(today(), -100), endDate: addDays(today(), -73) }),
    );
    await approveAll(s, await instanceOf(s, first.requestId));
    const second = await submitLeaveRequest(
      db(),
      s.emp,
      request({ leaveTypeId: sick, startDate: addDays(today(), -60), endDate: addDays(today(), -56) }),
    );
    await approveAll(s, await instanceOf(s, second.requestId));
    const days = (await getLeaveRequest(db(), s.hr, second.requestId)).days.map((d) => d.payPercent);
    // 28 days used: two more in full, then 75%.
    expect(days).toEqual([100, 100, 75, 75, 75]);
  });

  it("leave days during probation push its end back by as many days, and cancelling takes them back", async () => {
    const s = await setup({ hire: { hireDate: addDays(today(), -10), probationDays: 90 } });
    const test = await plainBalanceType(s);
    await adjustLeaveBalance(db(), s.hr, {
      employeeId: s.employeeId,
      leaveTypeId: test,
      amount: 10,
      date: null,
      note: "start",
    });
    const period = () =>
      asOwner(s, (tx) => tx.employmentPeriod.findFirstOrThrow({ where: { employeeId: s.employeeId } }));
    const before = (await period()).probationEndDate!.toISOString().slice(0, 10);
    const start = addDays(today(), 5);
    const r = await submitLeaveRequest(
      db(),
      s.emp,
      request({ leaveTypeId: test, startDate: start, endDate: addDays(start, 2) }),
    );
    await approveAll(s, await instanceOf(s, r.requestId));
    expect((await period()).probationEndDate!.toISOString().slice(0, 10)).toBe(addDays(before, 3));
    const c = await requestLeaveCancellation(db(), s.emp, { requestId: r.requestId, reason: "No longer needed" });
    const cancellation = await asOwner(s, (tx) =>
      tx.leaveCancellation.findFirstOrThrow({ where: { id: c.cancellationId } }),
    );
    await approveAll(s, cancellation.workflowInstanceId!);
    expect((await period()).probationEndDate!.toISOString().slice(0, 10)).toBe(before);
  });
});

describe("overtime as time off (D52)", () => {
  it("credits approved overtime hours to compensatory leave", async () => {
    const s = await setup();
    const { id: shiftId } = await createShift(db(), s.hr, {
      companyId: s.companyId,
      code: "DAY",
      nameAr: "الصباحية",
      nameEn: "Day",
      type: "fixed",
      effectiveFrom: today(),
      segments: [{ start: "08:00", end: "17:00" }],
      breaks: [{ minutes: 60, paid: false, start: null }],
      graceLateMin: null,
      graceEarlyMin: null,
      graceMode: null,
      minOvertimeMin: null,
      earlyCheckinCounts: null,
    });
    await assignSchedule(db(), s.hr, {
      companyId: s.companyId,
      target: "employees",
      employeeIds: [s.employeeId],
      branchId: null,
      departmentId: null,
      layer: "base",
      effectiveFrom: today(),
      lastDay: null,
      kind: "fixed_shift",
      shiftId,
      weekly: null,
      rotationId: null,
      rotationAnchorDate: null,
      label: null,
    });
    const day = addDays(today(), 3);
    const { overtimeId } = await requestOvertime(db(), s.emp, {
      workDate: day,
      minutes: 120,
      reason: "Month end",
      compensation: "time_off",
    });
    // The day's calculation found 150 minutes; 120 were asked for.
    await asOwner(s, (tx) => tx.overtimeRecord.update({ where: { id: overtimeId }, data: { candidateMinutes: 150 } }));
    const rec = await asOwner(s, (tx) => tx.overtimeRecord.findFirstOrThrow({ where: { id: overtimeId } }));
    await approveAll(s, rec.workflowInstanceId!);
    const done = await asOwner(s, (tx) => tx.overtimeRecord.findFirstOrThrow({ where: { id: overtimeId } }));
    expect(done).toMatchObject({ status: "approved", approvedMinutes: 120, compensation: "time_off" });
    expect(done.toilLedgerEntryId).not.toBeNull();
    const comp = await typeId(s, "COMP");
    expect((await ledger(s, comp)).map((e) => `${e.kind}:${e.amount}`)).toEqual(["overtime_credit:2.0000"]);
    expect((await leaveBalances(db(), s.emp, null)).find((b) => b.leaveTypeId === comp)).toMatchObject({ balance: 2 });
  });
});
