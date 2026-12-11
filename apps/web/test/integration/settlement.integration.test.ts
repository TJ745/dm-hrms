// Phase 12: end of service and final settlement (MODULES L) against the real database. FS-01 runs
// end to end: the June salary through the payroll engine, EOS-01, LV-05 and a 3,000 loan balance.
// A settlement is approved by the Finance Approver (D62), locked, and then never changes, even
// when the rules change or through SQL (AC2). The months it pays are left out of regular runs, and
// a month a closed run paid isn't paid again (D61). EOS-03/EOS-05 (Art. 87), the reversal, the
// provision and the exited employee's limited self-service are covered too.
import { calculateRun, regularRunEmployees, loadRunHeader } from "@dmhr/attendance";
import { type Tx, withTenant } from "@dmhr/database";
import { type CompanyInput, type HireInput, eosVersionInput, hireInput } from "@dmhr/validation";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type TenantContext, exitedAccess, limitExited } from "@/server/context";
import "@/server/dal/subjects";
import { hireEmployee } from "@/server/dal/employees/employees";
import { submitExit } from "@/server/dal/employees/lifecycle";
import { adjustLeaveBalance } from "@/server/dal/leave/balances";
import { disburseLoan, requestLoan } from "@/server/dal/loans/loans";
import { createLoanType } from "@/server/dal/loans/types";
import { saveBranch } from "@/server/dal/organization/branches";
import { saveCompany } from "@/server/dal/organization/companies";
import { saveDepartment } from "@/server/dal/organization/structure";
import { createRun, lockRun, requestCalculation, submitRun } from "@/server/dal/payroll/runs";
import { setSalary, setSiMembership } from "@/server/dal/payroll/salary";
import { listComponents, listStructures } from "@/server/dal/payroll/setup";
import { activateRuleSet, addRuleVersion, copyRuleSet, listRuleSets } from "@/server/dal/settlements/rules";
import {
  addManualLine,
  createSettlement,
  getSettlement,
  liabilityReport,
  listLeavers,
  lockSettlement,
  markSettlementPaid,
  overrideLine,
  provisionPreview,
  recalculateSettlement,
  removeManualLine,
  reverseSettlement,
  submitSettlement,
} from "@/server/dal/settlements/settlements";
import { decideTask } from "@/server/dal/workflow";
import {
  type TestTenant,
  addMember,
  closeClients,
  contextFor,
  createTenant,
  db,
  expectCode,
  outboxFor,
  ownerContext,
  platformClient,
} from "./fixtures";

afterAll(closeClients);

const TZ = "Asia/Riyadh";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());

type Setup = {
  t: TestTenant;
  owner: TenantContext;
  hr: TenantContext;
  po: TenantContext;
  fin: TenantContext;
  emp: TenantContext;
  companyId: string;
  /** FS-01: hired 2019-01-01, ended by the employer on 2026-06-30. */
  fs01: string;
  /** EOS-03: hired 2023-03-01, resigned with the last day 2026-06-30. */
  eos03: string;
  /** Still employed (hired 2021-01-01): the provision. */
  current: string;
  approvers: Map<string, TenantContext>;
  component: (code: string) => string;
};

let s: Setup;

const asOwner = <T>(fn: (tx: Tx) => Promise<T>) =>
  withTenant(db(), { tenantId: s.t.tenantId, userId: s.t.owner.id }, fn);

async function approveAll(instanceId: string): Promise<number> {
  let decided = 0;
  for (let i = 0; i < 10; i++) {
    const tasks = await asOwner((tx) =>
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

function companyData(): CompanyInput {
  const n = String(Date.now() % 1_000_000).padStart(6, "0");
  return {
    nameAr: "شركة المخالصات",
    nameEn: "Settlement Co",
    crNumber: `42${n}01`,
    vatNumber: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    timezone: TZ,
    workWeek: [0, 1, 2, 3, 4, 5, 6],
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: "S",
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
  };
}

let person = 0;
function hireData(org: { companyId: string; branchId: string; departmentId: string }, over: Partial<HireInput>) {
  person += 1;
  return hireInput.parse({
    firstNameAr: "سعد",
    familyNameAr: `المخالصة${person}`,
    firstNameEn: "Saad",
    familyNameEn: `Settle${person}`,
    gender: "male",
    nationality: "SA",
    address: {},
    ...org,
    ...over,
  });
}

/** The standard structure: basic 10,000 gives housing 2,500 and transport 1,000 (FS-01). */
async function standardSalary(employeeId: string, from: string) {
  const structures = await listStructures(db(), s.hr, s.companyId);
  const standard = structures.find((x) => x.code === "STANDARD")!;
  await setSalary(db(), s.hr, {
    employeeId,
    effectiveFrom: from,
    structureId: standard.id,
    reason: "Contract",
    lines: [{ componentId: s.component("BASIC"), amount: "10000" }],
  } as never);
}

async function exit(employeeId: string, over: { kind: "resignation" | "termination"; noticeGivenOn: string }) {
  const { eventId } = await submitExit(db(), s.hr, {
    employeeId,
    kind: over.kind,
    noticeGivenOn: over.noticeGivenOn,
    lastWorkingDay: "2026-06-30",
    exitDate: "2026-06-30",
    exitType: over.kind,
    reason: "Leaving",
    idempotencyKey: crypto.randomUUID(),
  });
  const event = await asOwner((tx) => tx.employeeEvent.findUniqueOrThrow({ where: { id: eventId } }));
  if (event.workflowInstanceId) await approveAll(event.workflowInstanceId);
  const period = await asOwner((tx) =>
    tx.employmentPeriod.findFirstOrThrow({
      where: { tenantId: s.t.tenantId, employeeId },
      orderBy: { hireDate: "desc" },
    }),
  );
  expect(period.exitDate?.toISOString().slice(0, 10)).toBe("2026-06-30");
}

const lineOf = (detail: Awaited<ReturnType<typeof getSettlement>>, kind: string) =>
  detail.lines.find((l) => l.kind === kind)!;
const settlementRow = (id: string) => asOwner((tx) => tx.finalSettlement.findUniqueOrThrow({ where: { id } }));

beforeAll(async () => {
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
    code: "OPS",
    nameAr: "العمليات",
    nameEn: "Operations",
  });
  const org = { companyId, branchId, departmentId };
  const { employeeId: fs01 } = await hireEmployee(db(), owner, hireData(org, { hireDate: "2019-01-01" }));
  const { employeeId: eos03 } = await hireEmployee(db(), owner, hireData(org, { hireDate: "2023-03-01" }));
  const { employeeId: current } = await hireEmployee(db(), owner, hireData(org, { hireDate: "2021-01-01" }));
  const member = await addMember(t, ["employee"], { name: "Employee" });
  await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
    tx.tenantMembership.update({ where: { id: member.membershipId }, data: { employeeId: fs01 } }),
  );
  const emp = await contextFor(member.userId, t.slug);
  const hrMember = await addMember(t, ["hr_admin"], { name: "HR Admin" });
  const poMember = await addMember(t, ["payroll_officer"], { name: "Payroll Officer" });
  const finMember = await addMember(t, ["finance_approver"], { name: "Finance Approver" });
  const [hr, po, fin] = await Promise.all([
    contextFor(hrMember.userId, t.slug),
    contextFor(poMember.userId, t.slug),
    contextFor(finMember.userId, t.slug),
  ]);
  const components = await listComponents(db(), po, companyId);
  s = {
    t,
    owner,
    hr,
    po,
    fin,
    emp,
    companyId,
    fs01,
    eos03,
    current,
    approvers: new Map([
      [hrMember.membershipId, hr],
      [poMember.membershipId, po],
      [finMember.membershipId, fin],
      [owner.membershipId, owner],
    ]),
    component: (code) => components.find((c) => c.code === code)!.id,
  };
  for (const [id, from] of [
    [fs01, "2019-01-01"],
    [eos03, "2023-03-01"],
    [current, "2021-01-01"],
  ] as const) {
    // Registered before July 2024: the legacy annuities rate (CALCULATIONS §8).
    await setSiMembership(db(), hr, { employeeId: id, siRegisteredOn: from, siExempt: false });
    await standardSalary(id, from);
  }
  // FS-01's loan: 3,000 in three installments, nothing deducted yet.
  const { id: loanTypeId } = await createLoanType(db(), po, {
    companyId,
    code: "PERSONAL",
    kind: "loan",
    nameAr: "قرض شخصي",
    nameEn: "Personal loan",
    maxAmount: null,
    maxSalaryMultiple: null,
    maxInstallments: 12,
    minServiceMonths: 0,
    maxConcurrent: 2,
    capPolicy: "block",
  } as never);
  const asked = await requestLoan(db(), emp, {
    employeeId: null,
    loanTypeId,
    principal: "3000",
    installmentCount: 3,
    firstPeriod: today().slice(0, 7),
    reason: null,
    consentFileId: null,
  } as never);
  const loan = await asOwner((tx) => tx.loan.findUniqueOrThrow({ where: { id: asked.loanId } }));
  await approveAll(loan.workflowInstanceId!);
  await disburseLoan(db(), po, { loanId: asked.loanId, reference: "TRX-1" });
  // FS-01: notice served (60 days before the last day); EOS-03: a resignation.
  await exit(fs01, { kind: "termination", noticeGivenOn: "2026-05-01" });
  await exit(eos03, { kind: "resignation", noticeGivenOn: "2026-05-31" });
}, 600_000);

describe("final settlement (MODULES L)", () => {
  let fsId: string;

  it("FS-01: unpaid June salary, EOS-01, LV-05 and the loan balance net 76,989.58", async () => {
    const leavers = await listLeavers(db(), s.po);
    expect(leavers.map((l) => l.employeeId).sort()).toEqual([s.fs01, s.eos03].sort());

    ({ id: fsId } = await createSettlement(db(), s.po, { employeeId: s.fs01, art87: false, art87Reason: null }));
    // LV-05: 12.5 unused days on the last working day.
    const first = await getSettlement(db(), s.po, fsId);
    const unused = Number((lineOf(first, "leave_encashment").inputs as { unusedDays: string }).unusedDays);
    const types = await asOwner((tx) =>
      tx.leaveType.findFirstOrThrow({ where: { tenantId: s.t.tenantId, companyId: s.companyId, category: "annual" } }),
    );
    if (unused !== 12.5)
      await adjustLeaveBalance(db(), s.hr, {
        employeeId: s.fs01,
        leaveTypeId: types.id,
        amount: Number((12.5 - unused).toFixed(4)),
        date: "2026-06-30",
        note: "FS-01",
      } as never);
    await recalculateSettlement(db(), s.po, { settlementId: fsId, art87: false, art87Reason: null });

    const d = await getSettlement(db(), s.po, fsId);
    expect(d.status).toBe("calculated");
    expect([d.service.years, d.service.months, d.service.days]).toEqual([7, 6, 0]);
    expect(d.eosWage).toBe("12500.00");
    expect(d.salaryFrom).toBe("2026-06-01");
    expect(lineOf(d, "unpaid_salary").amount).toBe("12281.25");
    expect(lineOf(d, "eos").amount).toBe("62500.00");
    expect(lineOf(d, "leave_encashment").amount).toBe("5208.33");
    expect(lineOf(d, "notice_compensation").amount).toBe("0.00");
    expect(lineOf(d, "loan_recovery").amount).toBe("-3000.00");
    expect(d.total).toBe("76989.58");
    // A second settlement for the same employment is refused.
    await expectCode(
      createSettlement(db(), s.po, { employeeId: s.fs01, art87: false, art87Reason: null }),
      "BUSINESS_RULE",
      "errors.settlements.exists",
    );
    expect((await listLeavers(db(), s.po)).map((l) => l.employeeId)).toEqual([s.eos03]);
  }, 300_000);

  it("D61: the settled month is left out of the regular run; a month a closed run paid isn't paid again", async () => {
    const { id: runId } = await createRun(db(), s.po, {
      companyId: s.companyId,
      period: "2026-06",
      type: "regular",
      note: null,
    });
    const header = await platformClient().$transaction((tx) => loadRunHeader(tx as Tx, s.t.tenantId, runId));
    const included = await platformClient().$transaction((tx) => regularRunEmployees(tx as Tx, header!));
    expect([...included].sort()).toEqual([s.eos03, s.current].sort());
    // Close June with EOS-03 in it: their settlement then pays no salary.
    await requestCalculation(db(), s.po, runId);
    await calculateRun(
      <T>(fn: (tx: Tx) => Promise<T>) => platformClient().$transaction((tx) => fn(tx as Tx), { timeout: 120_000 }),
      s.t.tenantId,
      runId,
    );
    const submitted = await submitRun(db(), s.po, runId);
    if (submitted.status === "pending") {
      const run = await asOwner((tx) => tx.payrollRun.findUniqueOrThrow({ where: { id: runId } }));
      await approveAll(run.workflowInstanceId!);
    }
    await lockRun(db(), s.po, runId);

    const { id } = await createSettlement(db(), s.po, { employeeId: s.eos03, art87: false, art87Reason: null });
    const d = await getSettlement(db(), s.po, id);
    expect(d.salaryFrom).toBeNull();
    expect(lineOf(d, "unpaid_salary").amount).toBe("0.00");
    // EOS-03: resignation after 3 years 4 months, a third of 20,833.33.
    expect(lineOf(d, "eos").amount).toBe("6944.44");
    // Notice given 30 days before the last day: served.
    expect(lineOf(d, "notice_compensation").amount).toBe("0.00");
    // EOS-05: the Art. 87 exception needs a reason and gives the full award.
    await recalculateSettlement(db(), s.po, { settlementId: id, art87: true, art87Reason: "Force majeure" });
    const art87 = await getSettlement(db(), s.po, id);
    expect(lineOf(art87, "eos").amount).toBe("20833.33");
    expect(art87.exit.art87).toBe(true);
  }, 600_000);

  it("overrides need settlement.override and a reason; manual lines add and remove", async () => {
    const eos = lineOf(await getSettlement(db(), s.po, fsId), "eos");
    await expectCode(
      overrideLine(db(), s.hr, { settlementId: fsId, lineId: eos.id, amount: 60000, reason: "x" }),
      "FORBIDDEN",
    );
    await overrideLine(db(), s.po, { settlementId: fsId, lineId: eos.id, amount: 60000, reason: "Agreed figure" });
    let d = await getSettlement(db(), s.po, fsId);
    expect(lineOf(d, "eos")).toMatchObject({ amount: "60000.00", calculatedAmount: "62500.00", overridden: true });
    expect(d.total).toBe("74489.58");
    // The override survives a recalculation; entering the calculated amount undoes it.
    // (A recalculation writes the lines again: the line has a new ID.)
    await recalculateSettlement(db(), s.po, { settlementId: fsId, art87: false, art87Reason: null });
    const kept = lineOf(await getSettlement(db(), s.po, fsId), "eos");
    expect(kept).toMatchObject({ amount: "60000.00", overrideReason: "Agreed figure" });
    await overrideLine(db(), s.po, { settlementId: fsId, lineId: kept.id, amount: 62500, reason: "Back" });
    d = await getSettlement(db(), s.po, fsId);
    expect(lineOf(d, "eos").overridden).toBe(false);

    await addManualLine(db(), s.po, {
      settlementId: fsId,
      kind: "manual_deduction",
      description: "Laptop",
      amount: 500,
    });
    d = await getSettlement(db(), s.po, fsId);
    const manual = lineOf(d, "manual_deduction");
    expect(manual.amount).toBe("-500.00");
    expect(d.total).toBe("76489.58");
    await removeManualLine(db(), s.po, { settlementId: fsId, lineId: manual.id });
    expect((await getSettlement(db(), s.po, fsId)).total).toBe("76989.58");
    const audits = await asOwner((tx) =>
      tx.auditLog.findMany({ where: { tenantId: s.t.tenantId, entityId: fsId, action: "settlement.override" } }),
    );
    expect(audits).toHaveLength(2);
  }, 300_000);

  it("D62: the Finance Approver approves; locking freezes the statement, even when the rules change (AC2)", async () => {
    const submitted = await submitSettlement(db(), s.po, fsId);
    expect(submitted.status).toBe("pending");
    await expectCode(
      recalculateSettlement(db(), s.po, { settlementId: fsId, art87: false, art87Reason: null }),
      "BUSINESS_RULE",
      "errors.settlements.notEditable",
    );
    const row = await settlementRow(fsId);
    const tasks = await asOwner((tx) =>
      tx.workflowTask.findMany({
        where: { tenantId: s.t.tenantId, instanceId: row.workflowInstanceId!, status: "open" },
      }),
    );
    expect(tasks.map((t) => s.approvers.get(t.assigneeMembershipId!))).toEqual([s.fin]);
    await approveAll(row.workflowInstanceId!);
    expect((await settlementRow(fsId)).status).toBe("approved");
    await lockSettlement(db(), s.po, fsId);
    expect((await settlementRow(fsId)).status).toBe("locked");
    const events = await outboxFor(s.t.tenantId, "settlement.statement");
    expect(events.map((e) => (e.payload as { settlementId: string }).settlementId)).toContain(fsId);

    // AC2: a new active rule set (one month per year from the start) doesn't touch it.
    const [preset] = await listRuleSets(db(), s.po, s.companyId);
    const { id: copyId } = await copyRuleSet(db(), s.po, {
      ruleSetId: preset!.id,
      nameAr: "قواعدنا",
      nameEn: "Our rules",
    });
    const version = (ruleSetId: string) =>
      eosVersionInput.parse({
        ruleSetId,
        effectiveFrom: today(),
        firstYears: 5,
        firstMonths: 1,
        laterMonths: 1,
        excludedUnpaidLeaveThresholdDays: 20,
        noticeDaysEmployee: 30,
        noticeDaysEmployer: 60,
        ...Object.fromEntries(
          [
            "resignation",
            "termination",
            "termination_art80",
            "contract_expiry",
            "mutual_agreement",
            "death",
            "disability",
            "other",
          ].map((t) => [`factor_${t}`, "0:1"]),
        ),
      });
    await addRuleVersion(db(), s.po, version(copyId));
    await expectCode(
      addRuleVersion(db(), s.po, version(preset!.id)),
      "BUSINESS_RULE",
      "errors.settlements.presetReadOnly",
    );
    await activateRuleSet(db(), s.po, { ruleSetId: copyId });
    const after = await getSettlement(db(), s.po, fsId);
    expect(lineOf(after, "eos").amount).toBe("62500.00");
    expect(after.total).toBe("76989.58");

    // Through SQL, as the application's role: refused by the triggers.
    await expect(
      asOwner((tx) => tx.settlementLine.updateMany({ where: { settlementId: fsId }, data: { amount: "1" } })),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      asOwner((tx) => tx.finalSettlement.update({ where: { id: fsId }, data: { total: "1" } })),
    ).rejects.toThrow(/cannot be changed/);
    await expect(asOwner((tx) => tx.finalSettlement.delete({ where: { id: fsId } }))).rejects.toThrow(
      /cannot be deleted|permission denied/,
    );
  }, 300_000);

  it("marking it paid recovers the loan; the exited employee keeps payslips and the statement for 90 days", async () => {
    await markSettlementPaid(db(), s.po, { settlementId: fsId, paidOn: "2026-07-05", reference: "BANK-9" });
    expect((await settlementRow(fsId)).status).toBe("paid");
    const loans = await asOwner((tx) =>
      tx.loan.findMany({ where: { tenantId: s.t.tenantId, employeeId: s.fs01 }, include: { installments: true } }),
    );
    expect(loans.map((l) => l.status)).toEqual(["settled"]);
    expect(loans[0]!.installments.every((i) => i.status === "settled")).toBe(true);
    const repayments = await asOwner((tx) => tx.loanRepayment.findMany({ where: { loanId: loans[0]!.id } }));
    expect(repayments.map((r) => r.amount.toFixed(2))).toEqual(["3000.00"]);
    await expectCode(
      reverseSettlement(db(), s.po, { settlementId: fsId, reason: "Mistake" }),
      "BUSINESS_RULE",
      "errors.settlements.notReversible",
    );

    // MODULES L: after the exit date, payslips and settlement documents only, then nothing.
    const status = await asOwner((tx) => tx.employee.findUniqueOrThrow({ where: { id: s.fs01 } }));
    expect(status.status).toBe("exited");
    const within = await asOwner((tx) => exitedAccess(tx, s.t.tenantId, s.fs01, new Date("2026-07-15T09:00:00Z")));
    expect(within).toBe("documents");
    const later = await asOwner((tx) => exitedAccess(tx, s.t.tenantId, s.fs01, new Date("2026-10-15T09:00:00Z")));
    expect(later).toBe("none");
    const limited = limitExited(s.emp.access, "documents");
    expect(limited.grants.flatMap((g) => [...g.permissions])).toEqual(["self.payslip.view"]);
    expect(limitExited(s.emp.access, "none").grants.flatMap((g) => [...g.permissions])).toEqual([]);
    // Exited on 2026-06-30: more than 90 days ago.
    expect(await asOwner((tx) => exitedAccess(tx, s.t.tenantId, s.eos03, new Date()))).toBe("none");
    // Somebody still employed isn't limited.
    expect(await asOwner((tx) => exitedAccess(tx, s.t.tenantId, s.current, new Date()))).toBeNull();
  }, 300_000);

  it("a locked settlement that isn't paid is reversed and the employee settled again", async () => {
    const row = await asOwner((tx) =>
      tx.finalSettlement.findFirstOrThrow({ where: { tenantId: s.t.tenantId, employeeId: s.eos03 } }),
    );
    await submitSettlement(db(), s.po, row.id);
    await approveAll((await settlementRow(row.id)).workflowInstanceId!);
    await lockSettlement(db(), s.po, row.id);
    await reverseSettlement(db(), s.po, { settlementId: row.id, reason: "Wrong exit type" });
    expect((await settlementRow(row.id)).status).toBe("reversed");
    const again = await createSettlement(db(), s.po, { employeeId: s.eos03, art87: false, art87Reason: null });
    expect(again.id).not.toBe(row.id);
  }, 300_000);

  it("the provision and the liability report use the active rules", async () => {
    expect(await provisionPreview(db(), s.po, s.fs01)).toBeNull();
    const preview = (await provisionPreview(db(), s.po, s.current))!;
    expect(preview.hireDate).toBe("2021-01-01");
    expect(preview.wage).toBe("12500.00");
    // The active set (AC2 above) gives a month per year from the start, whatever the exit.
    expect(Math.abs(Number(preview.award) - Number(preview.service.serviceYears) * 12500)).toBeLessThan(2);
    expect(preview.resignation).toBe(preview.award);
    const report = await liabilityReport(db(), s.po);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({ companyId: s.companyId, employees: 1, withoutSalary: 0 });
    expect(report.total).toBe(preview.award);
    await expect(provisionPreview(db(), s.emp, s.current)).rejects.toThrow();
  }, 120_000);
});
