// Phase 11: payroll and loans (MODULES J, K) against the real database. The golden month PAY-01
// (with OT-01, SI-01 and a loan installment) runs end to end through the engine; locked results
// can't change, even through SQL (AC2); a reversal undoes a locked run and a new regular run
// replaces it (AC3); changed inputs make a calculated run stale; loans follow LN-01 and LN-02,
// with deferral moving installments (MODULES K AC2).
import { calculateRun } from "@dmhr/attendance";
import { type Tx, createClient, withTenant } from "@dmhr/database";
import { type CompanyInput, type HireInput, hireInput } from "@dmhr/validation";
import { afterAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import "@/server/dal/subjects";
import { hireEmployee } from "@/server/dal/employees/employees";
import { requestLoan, requestLoanChange, disburseLoan } from "@/server/dal/loans/loans";
import { createLoanType } from "@/server/dal/loans/types";
import { saveBranch } from "@/server/dal/organization/branches";
import { saveCompany } from "@/server/dal/organization/companies";
import { saveDepartment } from "@/server/dal/organization/structure";
import { createInput } from "@/server/dal/payroll/inputs";
import { getPayslip, listMyPayslips } from "@/server/dal/payroll/payslips";
import { createRun, lockRun, requestCalculation, reverseRun, submitRun } from "@/server/dal/payroll/runs";
import { setSalary, setSiMembership } from "@/server/dal/payroll/salary";
import { listComponents, listStructures } from "@/server/dal/payroll/setup";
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
const thisPeriod = () => today().slice(0, 7);
const nextPeriod = (p: string) => {
  const [y, m] = p.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};
const date = (iso: string) => new Date(`${iso}T00:00:00Z`);

let seq = 0;
function companyData(): CompanyInput {
  seq += 1;
  const n = String(Date.now() % 1_000_000).padStart(6, "0");
  return {
    nameAr: "شركة الرواتب",
    nameEn: `Payroll Co ${seq}`,
    crNumber: `41${n}${String(seq).padStart(2, "0")}`,
    vatNumber: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    timezone: TZ,
    workWeek: [0, 1, 2, 3, 4, 5, 6],
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: `P${seq}`,
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
  };
}

type Setup = {
  t: TestTenant;
  owner: TenantContext;
  hr: TenantContext;
  po: TenantContext;
  fin: TenantContext;
  emp: TenantContext;
  companyId: string;
  branchId: string;
  employeeId: string;
  component: (code: string) => string;
  approvers: Map<string, TenantContext>;
};

let person = 0;
function hireData(s: { companyId: string; branchId: string; departmentId: string }, over: Partial<HireInput> = {}) {
  person += 1;
  return hireInput.parse({
    firstNameAr: "خالد",
    familyNameAr: `الرواتب${person}`,
    firstNameEn: "Khalid",
    familyNameEn: `Payroll${person}`,
    gender: "male",
    nationality: "SA",
    address: {},
    companyId: s.companyId,
    branchId: s.branchId,
    departmentId: s.departmentId,
    hireDate: "2020-01-01",
    ...over,
  });
}

/**
 * A company with the presets (components, the standard structure, Saudi social insurance), one
 * Saudi employee with a member account and legacy SI rates (registered 2020), an HR admin, a
 * payroll officer and a finance approver. Nobody manages the employee: the manager step of a
 * loan falls back to HR admins.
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
  const { departmentId } = await saveDepartment(db(), owner, {
    companyId,
    parentId: null,
    code: "FIN",
    nameAr: "المالية",
    nameEn: "Finance",
  });
  const { employeeId } = await hireEmployee(db(), owner, hireData({ companyId, branchId, departmentId }));
  const member = await addMember(t, ["employee"], { name: "Employee" });
  await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
    tx.tenantMembership.update({ where: { id: member.membershipId }, data: { employeeId } }),
  );
  const emp = await contextFor(member.userId, t.slug);
  const hrMember = await addMember(t, ["hr_admin"], { name: "HR Admin" });
  const hr = await contextFor(hrMember.userId, t.slug);
  const poMember = await addMember(t, ["payroll_officer"], { name: "Payroll Officer" });
  const po = await contextFor(poMember.userId, t.slug);
  const finMember = await addMember(t, ["finance_approver"], { name: "Finance Approver" });
  const fin = await contextFor(finMember.userId, t.slug);
  const components = await listComponents(db(), po, companyId);
  await setSiMembership(db(), hr, { employeeId, siRegisteredOn: "2020-01-01", siExempt: false });
  return {
    t,
    owner,
    hr,
    po,
    fin,
    emp,
    companyId,
    branchId,
    employeeId,
    component: (code) => components.find((c) => c.code === code)!.id,
    approvers: new Map([
      [hrMember.membershipId, hr],
      [poMember.membershipId, po],
      [finMember.membershipId, fin],
      [owner.membershipId, owner],
    ]),
  };
}

const asOwner = <T>(s: Setup, fn: (tx: Tx) => Promise<T>) =>
  withTenant(db(), { tenantId: s.t.tenantId, userId: s.t.owner.id }, fn);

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

/** The standard structure: basic 10,000 gives housing 2,500 and transport 1,000 (PAY-01). */
async function standardSalary(s: Setup, basic = "10000", from = "2020-01-01") {
  const structures = await listStructures(db(), s.hr, s.companyId);
  const standard = structures.find((x) => x.code === "STANDARD")!;
  await setSalary(db(), s.hr, {
    employeeId: s.employeeId,
    effectiveFrom: from,
    structureId: standard.id,
    reason: "Contract",
    lines: [{ componentId: s.component("BASIC"), amount: basic }],
  } as never);
}

/** What the worker does on `payroll.calculate`: the engine through the platform role. */
async function calculate(s: Setup, runId: string) {
  await requestCalculation(db(), s.po, runId);
  const result = await calculateRun(
    <T>(fn: (tx: Tx) => Promise<T>) => platformClient().$transaction((tx) => fn(tx as Tx), { timeout: 120_000 }),
    s.t.tenantId,
    runId,
  );
  expect(result.status).toBe("calculated");
}

async function runOf(s: Setup, runId: string) {
  return asOwner(s, (tx) => tx.payrollRun.findUniqueOrThrow({ where: { id: runId } }));
}

/** The employee's current results in a run, with each line's amount by code. */
async function resultOf(s: Setup, runId: string) {
  const run = await runOf(s, runId);
  const re = await asOwner(s, (tx) =>
    tx.payrollRunEmployee.findFirstOrThrow({
      where: { tenantId: s.t.tenantId, runId, employeeId: s.employeeId, calcVersion: run.calcVersion },
      include: { lines: true },
    }),
  );
  const line = (code: string) =>
    re.lines
      .filter((l) => l.code === code)
      .reduce((n, l) => n + Number(l.amount), 0)
      .toFixed(2);
  return { re, line };
}

/** Calculate, submit, approve (finance) and lock a run. */
async function closeRun(s: Setup, runId: string) {
  await calculate(s, runId);
  const submitted = await submitRun(db(), s.po, runId);
  if (submitted.status === "pending") {
    const run = await runOf(s, runId);
    expect(await approveAll(s, run.workflowInstanceId!)).toBeGreaterThan(0);
  }
  expect((await runOf(s, runId)).status).toBe("approved");
  await lockRun(db(), s.po, runId);
  expect((await runOf(s, runId)).status).toBe("locked");
}

async function personalLoanType(s: Setup, capPolicy: "block" | "allow_with_consent" = "block", code = "PERSONAL") {
  const { id } = await createLoanType(db(), s.po, {
    companyId: s.companyId,
    code,
    kind: "loan",
    nameAr: "قرض شخصي",
    nameEn: "Personal loan",
    maxAmount: null,
    maxSalaryMultiple: null,
    maxInstallments: 12,
    minServiceMonths: 0,
    maxConcurrent: 2,
    capPolicy,
  } as never);
  return id;
}

/** A loan the employee asks for, approved (manager → finance) and paid out. */
async function activeLoan(s: Setup, loanTypeId: string, principal: string, installmentCount: number) {
  const asked = await requestLoan(db(), s.emp, {
    employeeId: null,
    loanTypeId,
    principal,
    installmentCount,
    firstPeriod: thisPeriod(),
    reason: null,
    consentFileId: null,
  } as never);
  const loan = await asOwner(s, (tx) => tx.loan.findUniqueOrThrow({ where: { id: asked.loanId } }));
  expect(await approveAll(s, loan.workflowInstanceId!)).toBe(2);
  expect((await asOwner(s, (tx) => tx.loan.findUniqueOrThrow({ where: { id: asked.loanId } }))).status).toBe(
    "approved",
  );
  await disburseLoan(db(), s.po, { loanId: asked.loanId, reference: "TRX-1" });
  return asked.loanId;
}

const installmentsOf = (s: Setup, loanId: string) =>
  asOwner(s, (tx) =>
    tx.loanInstallment.findMany({
      where: { tenantId: s.t.tenantId, loanId, scheduleVersion: { active: true } },
      orderBy: { seq: "asc" },
    }),
  );

/** The PAY-01 month in the current period: 10 overtime hours, 2 absent days, a 500 installment. */
async function payMonth(s: Setup) {
  const period = thisPeriod();
  await standardSalary(s);
  await asOwner(s, async (tx) => {
    await tx.overtimeRecord.create({
      data: {
        tenantId: s.t.tenantId,
        employeeId: s.employeeId,
        workDate: date(`${period}-05`),
        kind: "workday",
        candidateMinutes: 600,
        approvedMinutes: 600,
        status: "approved",
        compensation: "pay",
        decidedAt: new Date(),
      },
    });
    for (const d of ["01", "02"])
      await tx.attendanceDay.create({
        data: {
          tenantId: s.t.tenantId,
          employeeId: s.employeeId,
          workDate: date(`${period}-${d}`),
          companyId: s.companyId,
          branchId: s.branchId,
          status: "absent",
          scheduledMinutes: 480,
          closed: true,
          calculatedAt: new Date(),
        },
      });
  });
  const loanId = await activeLoan(s, await personalLoanType(s), "500", 1);
  const { id: runId } = await createRun(db(), s.po, { companyId: s.companyId, period, type: "regular", note: null });
  return { period, runId, loanId };
}

describe("payroll runs (MODULES J)", () => {
  it("PAY-01 / OT-01 / SI-01 end to end: the engine nets 11,652.08 and locking freezes everything", async () => {
    const s = await setup();
    const { period, runId, loanId } = await payMonth(s);
    await calculate(s, runId);

    const { re, line } = await resultOf(s, runId);
    expect(line("BASIC")).toBe("10000.00");
    expect(line("HOUSING")).toBe("2500.00");
    expect(line("TRANSPORT")).toBe("1000.00");
    expect(line("OVERTIME")).toBe("770.83");
    expect(re.gross.toFixed(2)).toBe("14270.83");
    expect(line("ABSENCE")).toBe("900.00");
    expect(line("SI_EMPLOYEE")).toBe("1218.75");
    expect(line("LOAN")).toBe("500.00");
    expect(re.totalDeductions.toFixed(2)).toBe("2618.75");
    expect(re.net.toFixed(2)).toBe("11652.08");
    expect(line("SI_EMPLOYER")).toBe("1468.75");
    expect(re.gross.plus(re.employerCost).toFixed(2)).toBe("15739.58");
    const calculated = await runOf(s, runId);
    expect(calculated.status).toBe("calculated");
    expect(calculated.totalNet.toFixed(2)).toBe("11652.08");

    // Only payroll staff run payroll; the employee sees nothing before the lock.
    await expectCode(
      createRun(db(), s.emp, { companyId: s.companyId, period, type: "off_cycle", note: null }),
      "FORBIDDEN",
    );
    expect(await listMyPayslips(db(), s.emp)).toHaveLength(0);

    // Submit → the finance approver approves (D57) → the payroll officer locks.
    const submitted = await submitRun(db(), s.po, runId);
    expect(submitted.status).toBe("pending");
    const pending = await runOf(s, runId);
    const tasks = await asOwner(s, (tx) =>
      tx.workflowTask.findMany({
        where: { tenantId: s.t.tenantId, instanceId: pending.workflowInstanceId!, status: "open" },
      }),
    );
    expect(tasks.map((x) => x.assigneeMembershipId)).toEqual([s.fin.membershipId]);
    await approveAll(s, pending.workflowInstanceId!);
    expect((await runOf(s, runId)).status).toBe("approved");
    await expectCode(lockRun(db(), s.fin, runId), "FORBIDDEN");
    await lockRun(db(), s.po, runId);

    const locked = await runOf(s, runId);
    expect(locked.status).toBe("locked");
    const [installment] = await installmentsOf(s, loanId);
    expect(installment!.status).toBe("deducted");
    expect(installment!.deductedRunEmployeeId).toBe(re.id);
    expect((await asOwner(s, (tx) => tx.loan.findUniqueOrThrow({ where: { id: loanId } }))).status).toBe("settled");
    const days = await asOwner(s, (tx) =>
      tx.attendanceDay.findMany({ where: { tenantId: s.t.tenantId, employeeId: s.employeeId } }),
    );
    expect(days.every((d) => d.payrollLocked)).toBe(true);

    // The payslip is published on lock (default setting) and the employee is told.
    const mine = await listMyPayslips(db(), s.emp);
    expect(mine).toHaveLength(1);
    const slip = await getPayslip(db(), s.emp, mine[0]!.id);
    expect(slip.net).toBe("11652.08");
    expect(slip.lines.some((l) => l.lineType === "employer_cost")).toBe(false);
    const notices = await asOwner(s, (tx) =>
      tx.notification.findMany({ where: { tenantId: s.t.tenantId, eventCode: "payslip_published" } }),
    );
    expect(notices).toHaveLength(1);
    const pdfJobs = await platformClient().outboxEvent.findMany({
      where: { tenantId: s.t.tenantId, type: "payroll.payslips" },
    });
    expect(pdfJobs).toHaveLength(1);

    // AC2: locked results never change, not even through SQL as the web app's own role: updates
    // and inserts hit the immutability triggers, deletes aren't even granted.
    const refused = async (fn: (tx: Tx) => Promise<unknown>, reason = /cannot be (changed|deleted)/) => {
      const error = await asOwner(s, fn).then(
        () => null,
        (e: unknown) => e,
      );
      expect(String(error)).toMatch(reason);
    };
    const notGranted = /cannot be (changed|deleted)|permission denied/;
    await refused((tx) => tx.payrollRunEmployee.update({ where: { id: re.id }, data: { overrideReason: "edited" } }));
    await refused((tx) =>
      tx.payslipLine.create({
        data: {
          tenantId: s.t.tenantId,
          runEmployeeId: re.id,
          lineType: "earning",
          code: "BONUS",
          labelAr: "مكافأة",
          labelEn: "Bonus",
          amount: "1",
          position: 99,
        },
      }),
    );
    await refused((tx) => tx.payrollRun.update({ where: { id: runId }, data: { totalNet: "1" } }));
    await refused((tx) => tx.payrollRun.update({ where: { id: runId }, data: { status: "calculated" } }));
    await refused((tx) => tx.payslip.update({ where: { id: mine[0]!.id }, data: { publishedAt: new Date(0) } }));
    await refused((tx) => tx.loanInstallment.update({ where: { id: installment!.id }, data: { amount: "1" } }));
    await refused((tx) =>
      tx.payrollInput.create({
        data: {
          tenantId: s.t.tenantId,
          companyId: s.companyId,
          periodId: locked.periodId,
          employeeId: s.employeeId,
          componentId: s.component("BONUS"),
          amount: "100",
          source: "manual",
        },
      }),
    );
    await refused(
      (tx) => tx.payslipLine.deleteMany({ where: { tenantId: s.t.tenantId, runEmployeeId: re.id } }),
      notGranted,
    );
    await refused((tx) => tx.payrollRun.delete({ where: { id: runId } }), notGranted);
    await refused((tx) => tx.payslip.delete({ where: { id: mine[0]!.id } }), notGranted);
    await refused((tx) => tx.loanInstallment.delete({ where: { id: installment!.id } }), notGranted);
    // …and through the app: the month is closed.
    await expectCode(
      createInput(db(), s.po, {
        companyId: s.companyId,
        period,
        employeeId: s.employeeId,
        componentId: s.component("BONUS"),
        amount: "100",
        note: null,
        runId: null,
      } as never),
      "BUSINESS_RULE",
      "errors.payroll.periodClosed",
    );
    await expectCode(requestCalculation(db(), s.po, runId), "BUSINESS_RULE", "errors.payroll.notCalculable");
  });

  it("AC3: a reversal undoes a locked run and a new regular run replaces it", async () => {
    const s = await setup();
    const { period, runId, loanId } = await payMonth(s);
    await closeRun(s, runId);

    const { id: reversalId } = await reverseRun(db(), s.po, { runId, reason: "Wrong overtime" });
    await expectCode(
      reverseRun(db(), s.po, { runId, reason: "Again" }),
      "BUSINESS_RULE",
      "errors.payroll.reversalExists",
    );
    await closeRun(s, reversalId);
    const reversal = await runOf(s, reversalId);
    expect(reversal.totalNet.toFixed(2)).toBe("-11652.08");

    expect((await runOf(s, runId)).status).toBe("reversed");
    const [installment] = await installmentsOf(s, loanId);
    expect(installment!.status).toBe("due");
    expect(installment!.deductedRunEmployeeId).toBeNull();
    expect((await asOwner(s, (tx) => tx.loan.findUniqueOrThrow({ where: { id: loanId } }))).status).toBe("active");
    const days = await asOwner(s, (tx) =>
      tx.attendanceDay.findMany({ where: { tenantId: s.t.tenantId, employeeId: s.employeeId } }),
    );
    expect(days.some((d) => d.payrollLocked)).toBe(false);
    // The employee's original payslip stays, marked reversed.
    const [slip] = await listMyPayslips(db(), s.emp);
    expect(slip!.runStatus).toBe("reversed");

    // The replacement run deducts the installment again.
    const { id: againId } = await createRun(db(), s.po, {
      companyId: s.companyId,
      period,
      type: "regular",
      note: null,
    });
    expect((await runOf(s, againId)).replacesRunId).toBe(runId);
    await calculate(s, againId);
    const { re } = await resultOf(s, againId);
    expect(re.net.toFixed(2)).toBe("11652.08");
  });

  it("a calculated run goes stale when its inputs change, and can't be submitted until recalculated", async () => {
    const s = await setup();
    await standardSalary(s);
    const period = thisPeriod();
    const { id: runId } = await createRun(db(), s.po, { companyId: s.companyId, period, type: "regular", note: null });
    await expectCode(
      createRun(db(), s.po, { companyId: s.companyId, period, type: "regular", note: null }),
      "BUSINESS_RULE",
      "errors.payroll.runExists",
    );
    await calculate(s, runId);
    expect((await resultOf(s, runId)).re.net.toFixed(2)).toBe("12281.25");

    // An input marks it stale at once.
    await createInput(db(), s.po, {
      companyId: s.companyId,
      period,
      employeeId: s.employeeId,
      componentId: s.component("BONUS"),
      amount: "1000",
      note: null,
      runId: null,
    } as never);
    expect((await runOf(s, runId)).status).toBe("stale");
    await expectCode(submitRun(db(), s.po, runId), "BUSINESS_RULE");
    await calculate(s, runId);
    expect((await resultOf(s, runId)).line("BONUS")).toBe("1000.00");

    // Attendance closing after the calculation is caught by the fingerprint on submit.
    await asOwner(s, (tx) =>
      tx.attendanceDay.create({
        data: {
          tenantId: s.t.tenantId,
          employeeId: s.employeeId,
          workDate: date(`${period}-03`),
          companyId: s.companyId,
          branchId: s.branchId,
          status: "absent",
          scheduledMinutes: 480,
          closed: true,
          calculatedAt: new Date(),
        },
      }),
    );
    await expectCode(submitRun(db(), s.po, runId), "BUSINESS_RULE", "errors.payroll.runStale");
    expect((await runOf(s, runId)).status).toBe("stale");

    // A new salary marks open runs stale too (D58).
    await calculate(s, runId);
    await standardSalary(s, "12000", `${period}-01`);
    expect((await runOf(s, runId)).status).toBe("stale");
  });
});

describe("loans and advances (MODULES K)", () => {
  it("LN-01: 5,000.00 in 3 is scheduled 1,666.67, 1,666.67, 1,666.66 from the first open month", async () => {
    const s = await setup();
    // Basic 20,000: a 27,000 fixed wage, so 1,666.67 is within the 10% recovery cap (2,700.00).
    await standardSalary(s, "20000");
    const loanId = await activeLoan(s, await personalLoanType(s), "5000", 3);
    const rows = await installmentsOf(s, loanId);
    const first = thisPeriod();
    expect(rows.map((r) => [r.period, r.amount.toFixed(2)])).toEqual([
      [first, "1666.67"],
      [nextPeriod(first), "1666.67"],
      [nextPeriod(nextPeriod(first)), "1666.66"],
    ]);

    // AC2: deferring moves the remaining installments one month later, in a new schedule version.
    const change = await requestLoanChange(db(), s.po, {
      loanId,
      kind: "defer",
      reason: "Hardship",
      reference: null,
    } as never);
    if (change.status === "pending") {
      const row = await asOwner(s, (tx) => tx.loanScheduleChange.findUniqueOrThrow({ where: { id: change.changeId } }));
      await approveAll(s, row.workflowInstanceId!);
    }
    const deferred = await installmentsOf(s, loanId);
    expect(deferred.map((r) => [r.period, r.amount.toFixed(2)])).toEqual([
      [nextPeriod(first), "1666.67"],
      [nextPeriod(nextPeriod(first)), "1666.67"],
      [nextPeriod(nextPeriod(nextPeriod(first))), "1666.66"],
    ]);
    const versions = await asOwner(s, (tx) =>
      tx.loanScheduleVersion.findMany({ where: { tenantId: s.t.tenantId, loanId }, orderBy: { version: "asc" } }),
    );
    expect(versions.map((v) => [v.version, v.active])).toEqual([
      [1, false],
      [2, true],
    ]);
  });

  it("LN-02: an installment above the recovery cap is blocked, or needs signed consent", async () => {
    const s = await setup();
    // Basic 8,000 alone: the loan cap base (fixed wage) is 8,000 and 10% of it is 800.00.
    await setSalary(db(), s.hr, {
      employeeId: s.employeeId,
      effectiveFrom: "2020-01-01",
      structureId: null,
      reason: "Contract",
      lines: [{ componentId: s.component("BASIC"), amount: "8000" }],
    } as never);
    const ask = (loanTypeId: string, principal: string) =>
      requestLoan(db(), s.emp, {
        employeeId: null,
        loanTypeId,
        principal,
        installmentCount: 1,
        firstPeriod: thisPeriod(),
        reason: null,
        consentFileId: null,
      } as never);
    const blocked = await personalLoanType(s, "block", "BLOCKED");
    const error = await ask(blocked, "1000").catch((e: unknown) => e);
    expect((error as { fieldErrors?: Record<string, string[]> }).fieldErrors?.principal).toEqual([
      "errors.loans.overCap",
    ]);
    const consent = await personalLoanType(s, "allow_with_consent", "CONSENT");
    const missing = await ask(consent, "1000").catch((e: unknown) => e);
    expect((missing as { fieldErrors?: Record<string, string[]> }).fieldErrors?.consentFileId).toEqual([
      "errors.loans.consentRequired",
    ]);
    // 800.00 is within the cap.
    const ok = await ask(blocked, "800");
    expect(ok.overCap).toBe(false);
  });
});

// Phase 17: the tenant purge after cancellation (PRD §12.2, Q12). A tenant with a locked payroll
// run (whose rows the guards make undeletable) is purged by `purge_tenant` through the platform
// role; another tenant is untouched; the bypass can't be borrowed by the app role.
describe("tenant purge (PRD §12.2)", () => {
  const purge = (tenantId: string) =>
    platformClient().$transaction(
      (tx) => tx.$queryRaw<{ counts: Record<string, number> }[]>`SELECT purge_tenant(${tenantId}::uuid) AS counts`,
      { timeout: 300_000, maxWait: 30_000 },
    );
  const rows = (tenantId: string, table: string) =>
    platformClient().$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = $1::uuid`,
      tenantId,
    );

  it("deletes a cancelled tenant's data after its export window, keeps the payroll audit trail and nothing else is touched", async () => {
    const s = await setup();
    const other = await setup();
    await standardSalary(s);
    const period = thisPeriod();
    const { id: runId } = await createRun(db(), s.po, { companyId: s.companyId, period, type: "regular", note: null });
    await closeRun(s, runId);
    const tenantId = s.t.tenantId;

    // Not cancelled: refused.
    await expect(purge(tenantId)).rejects.toThrow(/not due for purging/);
    // Cancelled, but still inside the 90-day export window: refused.
    await platformClient().tenant.update({
      where: { id: tenantId },
      data: { status: "cancelled", cancelledAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) },
    });
    await expect(purge(tenantId)).rejects.toThrow(/not due for purging/);

    // The app role can't borrow the bypass: the setting alone doesn't unlock the guards.
    await expect(
      withTenant(db(), { tenantId, userId: s.t.owner.id }, async (tx) => {
        await tx.$executeRaw`SELECT set_config('dmhr.purge_tenant', ${tenantId}, true)`;
        await tx.$executeRaw`UPDATE payroll_run SET note = 'changed' WHERE tenant_id = ${tenantId}::uuid AND id = ${runId}::uuid`;
      }),
    ).rejects.toThrow(/cannot be changed/);

    // Past the window: purged.
    await platformClient().tenant.update({
      where: { id: tenantId },
      data: { purgeAfter: new Date(Date.now() - 86_400_000) },
    });
    const [result] = await purge(tenantId);
    expect(result!.counts.employee).toBe(1);
    expect(result!.counts.payroll_run).toBe(1);

    const tenant = await platformClient().tenant.findUniqueOrThrow({ where: { id: tenantId } });
    expect(tenant.status).toBe("purged");
    // Every tenant table but the kept ones is empty for the tenant, counted as the schema owner
    // with the purge settings on, so rows a policy hid from the purge would show here.
    const owner = createClient({ connectionString: process.env.DATABASE_URL_OWNER!, max: 1 });
    try {
      const left = await owner.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true), set_config('dmhr.purge_tenant', ${tenantId}, true)`;
        // One statement: each table's count through query_to_xml.
        const counts = await tx.$queryRaw<{ name: string; n: number }[]>`
          SELECT c.oid::regclass::text AS name,
                 (xpath('/row/n/text()', query_to_xml(
                   format('SELECT count(*) AS n FROM %s WHERE tenant_id = %L', c.oid::regclass, ${tenantId}::text),
                   false, true, '')))[1]::text::int AS n
          FROM pg_class c
          WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
            AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
            AND c.relname <> ALL (ARRAY['invoice', 'invoice_line', 'payment', 'subscription', 'tenant_billing_profile', 'usage_snapshot', 'audit_log'])`;
        expect(counts.length).toBeGreaterThan(95);
        // The payroll audit trail stays (PRD §12.3); the rest of the audit log goes.
        const kept = await tx.$queryRaw<{ entity_type: string }[]>`
          SELECT DISTINCT entity_type FROM audit_log WHERE tenant_id = ${tenantId}::uuid ORDER BY 1`;
        expect(kept.map((k) => k.entity_type)).toContain("payroll_run");
        expect(kept.map((k) => k.entity_type)).not.toContain("company");
        return Object.fromEntries(counts.filter((c) => c.n > 0).map((c) => [c.name, c.n]));
      });
      expect(left).toEqual({});
    } finally {
      await owner.$disconnect();
    }
    // Nothing else changed: the other tenant still has its people and data.
    expect((await rows(other.t.tenantId, "employee"))[0]!.n).toBe(1);
    expect((await rows(other.t.tenantId, "company"))[0]!.n).toBe(1);

    // Running it again is refused (already purged), and the app role can't call it at all.
    await expect(purge(tenantId)).rejects.toThrow(/not due for purging/);
    await expect(
      withTenant(
        db(),
        { tenantId: other.t.tenantId, userId: other.t.owner.id },
        (tx) => tx.$queryRaw`SELECT purge_tenant(${other.t.tenantId}::uuid)`,
      ),
    ).rejects.toThrow(/permission denied/);
  });
});
