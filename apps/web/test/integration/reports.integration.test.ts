// Phase 16: reports and analytics (MODULES Q) against the real database. Report totals match
// the underlying records (the reconciliation AC); a branch-scoped member's reports and exports
// hold only their branch; money needs report.payroll.view (D78); an export request is queued,
// audited and built as the member under RLS (D79).
import { type Tx, uuidv7, withTenant } from "@dmhr/database";
import { mayRun, paramsSchema, reportByCode, reportXlsx, runReport } from "@dmhr/reports";
import { type CompanyInput, hireInput } from "@dmhr/validation";
import { loadAccess } from "@dmhr/workflows/db";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import "@/server/dal/subjects";
import { hireEmployee } from "@/server/dal/employees/employees";
import { saveBranch } from "@/server/dal/organization/branches";
import { saveCompany } from "@/server/dal/organization/companies";
import { saveDepartment } from "@/server/dal/organization/structure";
import { analytics, myExports, reportCatalogue, startReportExport, viewReport } from "@/server/dal/reports";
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
} from "./fixtures";

afterAll(closeClients);

const TZ = "Asia/Riyadh";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
const monthStart = `${today.slice(0, 7)}-01`;
const prev = (() => {
  const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1));
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    start: d.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
  };
})();
const date = (iso: string) => new Date(`${iso}T00:00:00Z`);

type World = {
  t: TestTenant;
  owner: TenantContext;
  companyId: string;
  hq: string;
  jed: string;
  departmentId: string;
  employees: { id: string; branchId: string; saudi: boolean }[];
  all: TenantContext;
  noMoney: TenantContext;
  jedOnly: TenantContext;
  jedMembershipId: string;
};

let w: World;

function companyData(): CompanyInput {
  const n = String(Date.now() % 1_000_000).padStart(6, "0");
  return {
    nameAr: "شركة التقارير",
    nameEn: "Reports Co",
    crNumber: `42${n}01`,
    vatNumber: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    timezone: TZ,
    workWeek: [0, 1, 2, 3, 4],
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: "R",
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
  };
}

const branch = (companyId: string, code: string, nameEn: string) => ({
  companyId,
  code,
  nameAr: nameEn,
  nameEn,
  timezone: null,
  address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
  workCalendarId: null,
});

/** An HR admin assignment at one branch, with sensitive permissions ticked. */
async function branchMember(t: TestTenant, branchId: string) {
  const m = await addMember(t, [], { name: "Branch HR" });
  await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
    tx.membershipRole.create({
      data: {
        tenantId: t.tenantId,
        membershipId: m.membershipId,
        roleId: t.roles.hr_admin,
        scopeType: "branch",
        branchId,
        includeSensitive: true,
      },
    }),
  );
  return m;
}

/** A custom role with every report but payroll and loans, and exports: no report.payroll.view. */
async function reportsViewer(t: TestTenant) {
  const m = await addMember(t, [], { name: "Reports viewer" });
  await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, async (tx) => {
    const role = await tx.role.create({
      data: { tenantId: t.tenantId, nameAr: "عارض التقارير", nameEn: "Reports viewer" },
    });
    const codes = [
      "report.employee.view",
      "report.attendance.view",
      "report.leave.view",
      "report.analytics.view",
      "report.export",
    ];
    for (const permissionCode of codes)
      await tx.rolePermission.create({ data: { tenantId: t.tenantId, roleId: role.id, permissionCode } });
    await tx.membershipRole.create({
      data: {
        tenantId: t.tenantId,
        membershipId: m.membershipId,
        roleId: role.id,
        scopeType: "tenant",
        includeSensitive: false,
      },
    });
  });
  return m;
}

const asOwner = <T>(fn: (tx: Tx) => Promise<T>) =>
  withTenant(db(), { tenantId: w.t.tenantId, userId: w.t.owner.id }, fn);

beforeAll(async () => {
  const t = await createTenant();
  const owner = await ownerContext(t);
  const { companyId } = await saveCompany(db(), owner, companyData());
  const { branchId: hq } = await saveBranch(db(), owner, branch(companyId, "HQ", "Riyadh HQ"));
  const { branchId: jed } = await saveBranch(db(), owner, branch(companyId, "JED", "Jeddah"));
  const { departmentId } = await saveDepartment(db(), owner, {
    companyId,
    parentId: null,
    code: "OPS",
    nameAr: "العمليات",
    nameEn: "Operations",
  });
  const people = [
    { branchId: hq, nationality: "SA" },
    { branchId: hq, nationality: "SA" },
    { branchId: hq, nationality: "EG" },
    { branchId: jed, nationality: "SA" },
    { branchId: jed, nationality: "IN" },
  ];
  const employees: World["employees"] = [];
  let i = 0;
  for (const p of people) {
    i += 1;
    const { employeeId } = await hireEmployee(
      db(),
      owner,
      hireInput.parse({
        firstNameAr: "موظف",
        familyNameAr: `التقارير${i}`,
        firstNameEn: "Staff",
        familyNameEn: `Reports${i}`,
        gender: i % 2 ? "male" : "female",
        nationality: p.nationality,
        address: {},
        companyId,
        branchId: p.branchId,
        departmentId,
        hireDate: "2020-01-01",
      }),
    );
    employees.push({ id: employeeId, branchId: p.branchId, saudi: p.nationality === "SA" });
  }
  const allM = await addMember(t, ["hr_admin"], { name: "HR all", includeSensitive: true });
  const noM = await reportsViewer(t);
  const jedM = await branchMember(t, jed);
  w = {
    t,
    owner,
    companyId,
    hq,
    jed,
    departmentId,
    employees,
    all: await contextFor(allM.userId, t.slug),
    noMoney: await contextFor(noM.userId, t.slug),
    jedOnly: await contextFor(jedM.userId, t.slug),
    jedMembershipId: jedM.membershipId,
  };

  await asOwner(async (tx) => {
    // Attendance this month: a mix of statuses per employee.
    const statuses = ["present", "present", "absent", "partial", "leave"] as const;
    for (const [n, e] of employees.entries()) {
      for (const [d, status] of statuses.entries()) {
        const day = new Date(date(monthStart).getTime() + d * 86_400_000);
        if (day.toISOString().slice(0, 10) > today) continue;
        await tx.attendanceDay.create({
          data: {
            tenantId: t.tenantId,
            employeeId: e.id,
            workDate: day,
            companyId,
            branchId: e.branchId,
            scheduledMinutes: status === "leave" ? 0 : 480,
            workedMinutes: status === "present" ? 480 : status === "partial" ? 240 : 0,
            lateMinutes: status === "present" && (n + d) % 2 === 0 ? 15 : 0,
            status,
            calculatedAt: new Date(),
          },
        });
      }
    }
  });
  await asOwner(async (tx) => {
    // Approved annual leave last month: 2 days for each employee (1.5 for the Jeddah ones).
    const annual = await tx.leaveType.findFirstOrThrow({
      where: { tenantId: t.tenantId, companyId, category: "annual" },
      select: { id: true },
    });
    for (const e of employees) {
      const days = e.branchId === jed ? [1, 0.5] : [1, 1];
      const requestId = uuidv7();
      await tx.leaveRequest.create({
        data: {
          id: requestId,
          tenantId: t.tenantId,
          employeeId: e.id,
          leaveTypeId: annual.id,
          companyId,
          startDate: date(prev.start),
          endDate: new Date(date(prev.start).getTime() + 86_400_000),
          endHalf: e.branchId === jed,
          amount: days.reduce((a, b) => a + b, 0),
          status: "approved",
          decidedAt: new Date(),
        },
      });
      for (const [k, amount] of days.entries()) {
        await tx.leaveRequestDay.create({
          data: {
            tenantId: t.tenantId,
            requestId,
            employeeId: e.id,
            date: new Date(date(prev.start).getTime() + k * 86_400_000),
            amount,
            leaveYearStart: date(`${prev.year}-01-01`),
          },
        });
      }
    }
  });
  await asOwner(async (tx) => {
    // A locked payroll run for last month: gross 10,000 + 1,000 per employee, SI lines.
    const period = await tx.payrollPeriod.create({
      data: {
        tenantId: t.tenantId,
        companyId,
        year: prev.year,
        month: prev.month,
        startDate: date(prev.start),
        endDate: date(prev.end),
      },
    });
    const run = await tx.payrollRun.create({
      data: {
        tenantId: t.tenantId,
        companyId,
        periodId: period.id,
        type: "regular",
        status: "calculated",
        calcVersion: 1,
      },
    });
    const totals = { gross: 0, deductions: 0, net: 0, employer: 0 };
    for (const [n, e] of employees.entries()) {
      const gross = 10_000 + n * 1_000;
      const si = e.saudi ? gross * 0.0975 : 0;
      const employer = e.saudi ? gross * 0.1175 : gross * 0.02;
      const pre = await tx.payrollRunEmployee.create({
        data: {
          tenantId: t.tenantId,
          runId: run.id,
          employeeId: e.id,
          calcVersion: 1,
          branchId: e.branchId,
          departmentId,
          employeeNumber: `R${String(n + 1).padStart(4, "0")}`,
          nameAr: `موظف ${n + 1}`,
          nameEn: `Staff ${n + 1}`,
          gross,
          totalDeductions: si,
          net: gross - si,
          employerCost: employer,
        },
      });
      const lines: { lineType: "earning" | "deduction" | "employer_cost"; code: string; amount: number }[] = [
        { lineType: "earning", code: "BASIC", amount: gross },
        ...(si ? [{ lineType: "deduction" as const, code: "SI_EMPLOYEE", amount: si }] : []),
        { lineType: "employer_cost", code: "SI_EMPLOYER", amount: employer },
      ];
      for (const [k, l] of lines.entries()) {
        await tx.payslipLine.create({
          data: { tenantId: t.tenantId, runEmployeeId: pre.id, ...l, labelAr: l.code, labelEn: l.code, position: k },
        });
      }
      totals.gross += gross;
      totals.deductions += si;
      totals.net += gross - si;
      totals.employer += employer;
    }
    await tx.payrollRun.update({
      where: { id: run.id },
      data: {
        status: "locked",
        employeeCount: employees.length,
        totalGross: totals.gross,
        totalDeductions: totals.deductions,
        totalNet: totals.net,
        totalEmployerCost: totals.employer,
        lockedAt: new Date(),
      },
    });
  });
  await asOwner(async (tx) => {
    // An active loan per Jeddah employee: 3 installments of 500, the first deducted.
    const loanType = await tx.loanType.create({
      data: {
        tenantId: t.tenantId,
        companyId,
        code: "PERSONAL",
        kind: "loan",
        nameAr: "قرض",
        nameEn: "Personal loan",
        maxInstallments: 12,
      },
    });
    for (const e of employees.filter((x) => x.branchId === jed)) {
      const loan = await tx.loan.create({
        data: {
          tenantId: t.tenantId,
          employeeId: e.id,
          companyId,
          loanTypeId: loanType.id,
          principal: 1_500,
          installmentCount: 3,
          firstPeriod: `${prev.year}-${String(prev.month).padStart(2, "0")}`,
          status: "active",
        },
      });
      const sv = await tx.loanScheduleVersion.create({
        data: { tenantId: t.tenantId, loanId: loan.id, version: 1, reason: "Initial schedule" },
      });
      for (const seq of [1, 2, 3]) {
        await tx.loanInstallment.create({
          data: {
            tenantId: t.tenantId,
            loanId: loan.id,
            scheduleVersionId: sv.id,
            seq,
            period: `2099-0${seq}`,
            amount: 500,
            status: seq === 1 ? "deducted" : "due",
          },
        });
      }
    }
  });
});

const params = (over: Record<string, string> = {}) => paramsSchema.parse({ from: monthStart, to: today, ...over });
const lastMonth = () => params({ from: prev.start, to: prev.end });
const view = (ctx: TenantContext, code: string, p = params()) =>
  viewReport(db(), ctx, { code, params: p, page: 1, locale: "en" });

describe("reconciliation (MODULES Q AC)", () => {
  it("headcount matches the employees employed on the date, by branch and nationality", async () => {
    const r = await view(w.all, "employees.headcount", params({ groupBy: "branch" }));
    expect(r.totals).toMatchObject({ total: 5, saudi: 3, nonSaudi: 2 });
    expect(r.rows.map((x) => [x.group, x.total])).toEqual([
      ["Jeddah", 2],
      ["Riyadh HQ", 3],
    ]);
  });

  it("the attendance summary matches the attendance days", async () => {
    const r = await view(w.all, "attendance.summary");
    const counts = await asOwner((tx) =>
      tx.attendanceDay.groupBy({
        by: ["status"],
        where: { tenantId: w.t.tenantId, workDate: { gte: date(monthStart), lte: date(today) } },
        _count: true,
      }),
    );
    const of = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
    expect(r.totals).toMatchObject({
      present: of("present") + of("partial"),
      absent: of("absent"),
      partial: of("partial"),
      leave: of("leave"),
      scheduled: of("present") + of("partial") + of("absent"),
    });
  });

  it("leave taken matches the approved request days", async () => {
    const r = await view(w.all, "leave.taken", lastMonth());
    expect(r.totals).toMatchObject({ employees: 5, requests: 5, days: 9 });
  });

  it("the payroll register and cost reports match the run totals", async () => {
    const run = await asOwner((tx) =>
      tx.payrollRun.findFirstOrThrow({ where: { tenantId: w.t.tenantId, companyId: w.companyId, status: "locked" } }),
    );
    const register = await view(w.all, "payroll.register", lastMonth());
    expect(register.rowCount).toBe(5);
    expect(register.totals).toEqual({
      gross: run.totalGross.toFixed(2),
      deductions: run.totalDeductions.toFixed(2),
      net: run.totalNet.toFixed(2),
      employerCost: run.totalEmployerCost.toFixed(2),
    });
    const cost = await view(w.all, "payroll.costByDepartment", lastMonth());
    expect(cost.totals?.net).toBe(run.totalNet.toFixed(2));
    const si = await view(w.all, "payroll.socialInsurance", lastMonth());
    expect(si.totals?.employeeShare).toBe(run.totalDeductions.toFixed(2));
    expect(si.totals?.employerShare).toBe(run.totalEmployerCost.toFixed(2));
  });

  it("outstanding loans match the due installments", async () => {
    const r = await view(w.all, "loans.outstanding");
    expect(r.totals).toMatchObject({
      principal: "3000.00",
      outstanding: "2000.00",
      repaid: "1000.00",
      dueInstallments: 4,
    });
  });

  it("the dashboard counts this month's headcount and last month's payroll cost", async () => {
    const a = await analytics(db(), w.all);
    const now = a.months.at(-1)!;
    expect(now).toMatchObject({ headcount: 5, saudi: 3, nonSaudi: 2, saudiPct: 60 });
    const last = a.months.find((m) => m.month === `${prev.year}-${String(prev.month).padStart(2, "0")}`)!;
    expect(Number(last.payrollCost)).toBeGreaterThan(0);
    expect(last.leaveDays).toBe(9);
  });
});

describe("scope and money (D78)", () => {
  it("a branch-scoped member sees only their branch", async () => {
    const hc = await view(w.jedOnly, "employees.headcount", params({ groupBy: "branch" }));
    expect(hc.rows.map((x) => x.group)).toEqual(["Jeddah"]);
    expect(hc.totals?.total).toBe(2);
    const reg = await view(w.jedOnly, "payroll.register", lastMonth());
    expect(reg.rowCount).toBe(2);
    const dir = await view(w.jedOnly, "employees.directory");
    expect(dir.rows.every((x) => x.branch === "Jeddah")).toBe(true);
    // Filtering for the other branch shows nothing rather than widening the reach.
    const other = await view(w.jedOnly, "employees.headcount", params({ branchId: w.hq }));
    expect(other.rowCount).toBe(0);
  });

  it("without report.payroll.view money columns are dropped and payroll reports refused", async () => {
    expect(reportCatalogue(w.noMoney).some((g) => g.area === "payroll")).toBe(false);
    const ot = await view(w.noMoney, "overtime.byEmployee", lastMonth());
    expect(ot.columns.map((c) => c.key)).not.toContain("cost");
    const lv = await view(w.noMoney, "leave.liability");
    expect(lv.columns.map((c) => c.key)).not.toContain("liability");
    await expectCode(view(w.noMoney, "payroll.register", lastMonth()), "FORBIDDEN");
    const a = await analytics(db(), w.noMoney);
    expect(a.shows.payroll).toBe(false);
    expect(a.months.every((m) => m.payrollCost === null)).toBe(true);
  });
});

describe("exports (D79)", () => {
  it("queues an export, audits it, and builds it as the member with only their branch", async () => {
    const { exportId } = await startReportExport(db(), w.jedOnly, {
      code: "employees.directory",
      format: "xlsx",
      from: today,
      to: today,
      locale: "en",
    });
    const events = await outboxFor(w.t.tenantId, "report.export_requested");
    expect(events.some((e) => (e.payload as { exportId: string }).exportId === exportId)).toBe(true);
    const mine = await myExports(db(), w.jedOnly);
    expect(mine[0]).toMatchObject({ id: exportId, status: "queued", code: "employees.directory" });
    expect(await myExports(db(), w.all)).not.toContainEqual(expect.objectContaining({ id: exportId }));
    const audited = await asOwner((tx) =>
      tx.auditLog.count({ where: { tenantId: w.t.tenantId, action: "report.export_requested", entityId: exportId } }),
    );
    expect(audited).toBe(1);

    // What the worker does (apps/worker reports/jobs.ts): access from the member's roles, under RLS as them.
    const file = await withTenant(db(), { tenantId: w.t.tenantId, userId: w.jedOnly.userId }, async (tx) => {
      const e = await tx.reportExport.findFirstOrThrow({ where: { id: exportId } });
      const def = reportByCode(e.reportCode)!;
      const access = await loadAccess(tx, w.jedMembershipId, null, ["core", "employees", "reports"]);
      expect(mayRun(access, def)).toBe(true);
      const result = await runReport(tx, {
        tenantId: w.t.tenantId,
        access,
        locale: "en",
        today,
        def,
        params: paramsSchema.parse(e.params),
      });
      return reportXlsx(result, { title: def.title, filters: [], generatedAt: new Date(), locale: "en" });
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file as unknown as ArrayBuffer);
    const values = wb.worksheets[0]!.getSheetValues()
      .flat()
      .filter((v) => typeof v === "string");
    expect(values).toContain("Jeddah");
    expect(values).not.toContain("Riyadh HQ");
  });

  it("needs report.export and a report the member may run", async () => {
    const officer = await addMember(w.t, ["hr_officer"], { name: "HR officer" });
    const ctx = await contextFor(officer.userId, w.t.slug);
    await expectCode(
      startReportExport(db(), ctx, {
        code: "employees.directory",
        format: "pdf",
        from: today,
        to: today,
        locale: "ar",
      }),
      "FORBIDDEN",
    );
    await expectCode(
      startReportExport(db(), w.noMoney, {
        code: "payroll.register",
        format: "pdf",
        from: today,
        to: today,
        locale: "ar",
      }),
      "FORBIDDEN",
    );
  });
});
