import { provisionFor } from "@dmhr/attendance";
import { Prisma } from "@dmhr/database";
import Decimal from "decimal.js";
import {
  C,
  EXIT_TYPE,
  FINAL_RUN,
  baseCode,
  col,
  empName,
  employedOn,
  inScope,
  money,
  nameOf,
  orgJoins,
  ym,
} from "../common";
import { variance } from "../formulas";
import { type OrgCols, positionsSql, reachSql } from "../reach";
import type { ReportDefinition, Row, RunContext } from "../types";

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const fix = (v: { toString(): string } | null | undefined) => (v == null ? null : new Decimal(v.toString()).toFixed(2));

/** A payroll row sits where the run placed it: the run's company, the branch and department it snapshotted. */
const RUN_ORG: OrgCols = {
  company: Prisma.raw("r.company_id"),
  branch: Prisma.raw("pre.branch_id"),
  department: Prisma.raw("pre.department_id"),
};

/** Employees of final runs whose period ends in the range, in scope (CALCULATIONS §13). */
const runEmployees = (c: RunContext, from: string, to: string, joins: Prisma.Sql = Prisma.empty) => Prisma.sql`
    payroll_run r
    JOIN payroll_period pp ON pp.tenant_id = r.tenant_id AND pp.id = r.period_id
    JOIN payroll_run_employee pre ON pre.tenant_id = r.tenant_id AND pre.run_id = r.id AND pre.calc_version = r.calc_version
    LEFT JOIN department d ON d.tenant_id = pre.tenant_id AND d.id = pre.department_id
    ${joins}
   WHERE r.tenant_id = ${c.tenantId}::uuid AND ${FINAL_RUN}
     AND pp.end_date BETWEEN ${from}::date AND ${to}::date AND ${inScope(c, RUN_ORG)}`;

const RUN_TYPE = {
  regular: ["شهري", "Regular"],
  off_cycle: ["خارج الدورة", "Off-cycle"],
  reversal: ["عكس", "Reversal"],
} as const;

const AMOUNTS = [
  col("gross", ["الإجمالي (ريال)", "Gross (SAR)"], "money", { total: true }),
  col("deductions", ["الاستقطاعات (ريال)", "Deductions (SAR)"], "money", { total: true }),
  col("net", ["الصافي (ريال)", "Net (SAR)"], "money", { total: true }),
  col("employerCost", ["تكلفة صاحب العمل (ريال)", "Employer cost (SAR)"], "money", { total: true }),
];

const LINES = Prisma.sql`JOIN payslip_line l ON l.tenant_id = pre.tenant_id AND l.run_employee_id = pre.id`;

const period = Prisma.sql`pp.year::text || '-' || lpad(pp.month::text, 2, '0')`;

export const payrollReports: ReportDefinition[] = [
  {
    code: "payroll.register",
    area: "payroll",
    permission: "report.payroll.view",
    module: "payroll",
    title: ["سجل الرواتب", "Payroll register"],
    period: "range",
    columns: [
      C.period,
      col("runType", ["نوع المسير", "Run type"], "text", { values: RUN_TYPE }),
      C.number,
      C.name,
      C.department,
      ...AMOUNTS,
    ],
    run: (c, p) => c.tx.$queryRaw`
      SELECT ${period} AS period, r.type::text AS "runType", pre.employee_number AS number, ${nameOf(c, "pre")} AS name,
             ${nameOf(c, "d")} AS department, ${money(Prisma.sql`pre.gross`)} AS gross,
             ${money(Prisma.sql`pre.total_deductions`)} AS deductions, ${money(Prisma.sql`pre.net`)} AS net,
             ${money(Prisma.sql`pre.employer_cost`)} AS "employerCost"
        FROM ${runEmployees(c, p.from, p.to)}
       ORDER BY pp.end_date, r.created_at, pre.employee_number LIMIT ${c.limit}`,
  },
  {
    code: "payroll.components",
    area: "payroll",
    permission: "report.payroll.view",
    module: "payroll",
    title: ["ملخص مكونات الراتب", "Component summary"],
    period: "range",
    columns: [
      col("lineType", ["النوع", "Type"], "text", {
        values: {
          earning: ["استحقاق", "Earning"],
          deduction: ["استقطاع", "Deduction"],
          employer_cost: ["تكلفة صاحب العمل", "Employer cost"],
        },
      }),
      col("code", ["الرمز", "Code"]),
      col("component", ["المكوّن", "Component"]),
      C.employees,
      col("amount", ["المبلغ (ريال)", "Amount (SAR)"], "money"),
    ],
    run: (c, p) => c.tx.$queryRaw`
      SELECT l.line_type::text AS "lineType", ${baseCode()} AS code,
             max(${Prisma.raw(`l.label_${c.locale === "ar" ? "ar" : "en"}`)}) FILTER (WHERE l.code NOT LIKE 'REV:%') AS component,
             count(DISTINCT pre.employee_id)::int AS employees, ${money(Prisma.sql`sum(l.amount)`)} AS amount
        FROM ${runEmployees(c, p.from, p.to, LINES)}
       GROUP BY 1, 2 ORDER BY 1, 2 LIMIT ${c.limit}`,
  },
  {
    code: "payroll.costByDepartment",
    area: "payroll",
    permission: "report.payroll.view",
    module: "payroll",
    title: ["تكلفة الرواتب حسب الإدارة", "Payroll cost by department"],
    period: "range",
    columns: [
      C.department,
      C.employees,
      ...AMOUNTS,
      col("totalCost", ["إجمالي التكلفة (ريال)", "Total cost (SAR)"], "money", { total: true }),
    ],
    run: (c, p) => c.tx.$queryRaw`
      SELECT coalesce(${nameOf(c, "d")}, '—') AS department, count(DISTINCT pre.employee_id)::int AS employees,
             ${money(Prisma.sql`sum(pre.gross)`)} AS gross, ${money(Prisma.sql`sum(pre.total_deductions)`)} AS deductions,
             ${money(Prisma.sql`sum(pre.net)`)} AS net, ${money(Prisma.sql`sum(pre.employer_cost)`)} AS "employerCost",
             ${money(Prisma.sql`sum(pre.gross + pre.employer_cost)`)} AS "totalCost"
        FROM ${runEmployees(c, p.from, p.to)}
       GROUP BY d.id, 1 ORDER BY 1 LIMIT ${c.limit}`,
  },
  {
    code: "payroll.variance",
    area: "payroll",
    permission: "report.payroll.view",
    module: "payroll",
    title: ["مقارنة الفترات", "Period-to-period variance"],
    period: "range",
    columns: [
      C.company,
      col("previousPeriod", ["الفترة السابقة", "Previous period"]),
      col("currentPeriod", ["الفترة الحالية", "Current period"]),
      C.number,
      C.name,
      col("previousNet", ["الصافي السابق (ريال)", "Previous net (SAR)"], "money", { total: true }),
      col("currentNet", ["الصافي الحالي (ريال)", "Current net (SAR)"], "money", { total: true }),
      col("change", ["التغير (ريال)", "Change (SAR)"], "money", { total: true }),
      col("changePct", ["التغير %", "Change %"], "pct"),
    ],
    run: async (c, p) => {
      // The latest period of each company ending in the range, against the month before it.
      const prevFrom = new Date(`${p.from}T00:00:00Z`);
      prevFrom.setUTCMonth(prevFrom.getUTCMonth() - 1, 1);
      const rows = await c.tx.$queryRaw<
        {
          companyId: string;
          company: string;
          m: number;
          employeeId: string;
          number: string;
          name: string;
          net: string;
        }[]
      >`
        SELECT r.company_id::text AS "companyId", ${nameOf(c, "co")} AS company, (pp.year * 12 + pp.month - 1)::int AS m,
               pre.employee_id::text AS "employeeId", max(pre.employee_number) AS number, max(${nameOf(c, "pre")}) AS name,
               sum(pre.net)::text AS net
          FROM ${runEmployees(c, iso(prevFrom)!, p.to, Prisma.sql`JOIN company co ON co.tenant_id = r.tenant_id AND co.id = r.company_id`)}
         GROUP BY 1, 2, 3, 4`;
      return varianceRows(rows, Number(p.from.slice(0, 4)) * 12 + Number(p.from.slice(5, 7)) - 1).slice(0, c.limit);
    },
  },
  {
    code: "payroll.socialInsurance",
    area: "payroll",
    permission: "report.payroll.view",
    module: "payroll",
    title: ["اشتراكات التأمينات الاجتماعية", "Social insurance contributions"],
    period: "range",
    columns: [
      C.period,
      C.number,
      C.name,
      col("nationality", ["الجنسية", "Nationality"], "text", {
        values: { saudi: ["سعودي", "Saudi"], nonSaudi: ["غير سعودي", "Non-Saudi"] },
      }),
      col("employeeShare", ["حصة الموظف (ريال)", "Employee share (SAR)"], "money", { total: true }),
      col("employerShare", ["حصة صاحب العمل (ريال)", "Employer share (SAR)"], "money", { total: true }),
      col("total", ["الإجمالي (ريال)", "Total (SAR)"], "money", { total: true }),
    ],
    run: (c, p) => c.tx.$queryRaw`
      SELECT ${period} AS period, pre.employee_number AS number, ${nameOf(c, "pre")} AS name,
             CASE WHEN e.nationality = 'SA' THEN 'saudi' ELSE 'nonSaudi' END AS nationality,
             ${money(Prisma.sql`coalesce(sum(l.amount) FILTER (WHERE ${baseCode()} = 'SI_EMPLOYEE'), 0)`)} AS "employeeShare",
             ${money(Prisma.sql`coalesce(sum(l.amount) FILTER (WHERE ${baseCode()} = 'SI_EMPLOYER'), 0)`)} AS "employerShare",
             ${money(Prisma.sql`coalesce(sum(l.amount), 0)`)} AS total
        FROM ${runEmployees(
          c,
          p.from,
          p.to,
          Prisma.sql`${LINES} AND ${baseCode()} IN ('SI_EMPLOYEE', 'SI_EMPLOYER')
          JOIN employee e ON e.tenant_id = pre.tenant_id AND e.id = pre.employee_id`,
        )}
       GROUP BY pp.end_date, 1, pre.employee_id, 2, 3, 4 ORDER BY pp.end_date, 2 LIMIT ${c.limit}`,
  },
  {
    code: "payroll.payment",
    area: "payroll",
    permission: "report.payroll.view",
    module: "payroll",
    title: ["ملف دفع الرواتب", "Payment export"],
    period: "range",
    columns: [
      C.period,
      C.number,
      C.name,
      col("bank", ["البنك", "Bank"]),
      col("iban", ["رقم الآيبان", "IBAN"]),
      col("accountHolder", ["صاحب الحساب", "Account holder"]),
      col("net", ["الصافي (ريال)", "Net (SAR)"], "money", { total: true }),
    ],
    run: async (c, p) => {
      // Full bank details only where employee.bank.view reaches (PERMISSIONS §3); elsewhere the IBAN's last 4.
      const bank = await c.reachOf(["employee.bank.view"]);
      return c.tx.$queryRaw<Row[]>`
        SELECT ${period} AS period, pre.employee_number AS number, ${nameOf(c, "pre")} AS name, ba.bank_name AS bank,
               CASE WHEN ba.iban IS NULL THEN NULL
                    WHEN ${reachSql(bank, RUN_ORG)} THEN ba.iban
                    ELSE '•••• ' || right(ba.iban, 4) END AS iban,
               CASE WHEN ${reachSql(bank, RUN_ORG)} THEN ba.account_holder END AS "accountHolder",
               ${money(Prisma.sql`pre.net`)} AS net
          FROM ${runEmployees(
            c,
            p.from,
            p.to,
            Prisma.sql`LEFT JOIN LATERAL (
              SELECT a.bank_name, a.iban, a.account_holder FROM employee_bank_account a
               WHERE a.tenant_id = pre.tenant_id AND a.employee_id = pre.employee_id AND a.effective_from <= pp.end_date
                 AND (a.effective_to IS NULL OR a.effective_to >= pp.end_date)
               ORDER BY a.effective_from DESC LIMIT 1
            ) ba ON TRUE`,
          )}
           AND r.status IN ('locked', 'paid') AND r.type IN ('regular', 'off_cycle')
         ORDER BY pp.end_date, pre.employee_number LIMIT ${c.limit}`;
    },
  },
];

/** Per employee: the net of each company's latest period in the range against the period before it. */
export function varianceRows(
  rows: {
    companyId: string;
    company: string;
    m: number;
    employeeId: string;
    number: string;
    name: string;
    net: string;
  }[],
  fromMonth: number,
) {
  const label = (m: number) => `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
  const latest = new Map<string, number>();
  for (const r of rows) if (r.m >= fromMonth) latest.set(r.companyId, Math.max(latest.get(r.companyId) ?? r.m, r.m));
  const out = [];
  for (const [companyId, cur] of latest) {
    const of = (m: number) =>
      new Map(rows.filter((r) => r.companyId === companyId && r.m === m).map((r) => [r.employeeId, r]));
    const now = of(cur);
    const before = of(cur - 1);
    for (const id of new Set([...now.keys(), ...before.keys()])) {
      const a = before.get(id);
      const b = now.get(id);
      const x = (a ?? b)!;
      const v = variance(a?.net ?? 0, b?.net ?? 0);
      out.push({
        company: x.company,
        previousPeriod: label(cur - 1),
        currentPeriod: label(cur),
        number: (b ?? a)!.number,
        name: (b ?? a)!.name,
        previousNet: fix(a?.net ?? 0),
        currentNet: fix(b?.net ?? 0),
        change: v.change,
        changePct: v.changePct,
      });
    }
  }
  return out.sort((x, y) => x.company.localeCompare(y.company) || x.number.localeCompare(y.number));
}

/** Loans sit in their company, and the employee's branch and department. */
const LOAN_ORG: OrgCols = {
  company: Prisma.raw("ln.company_id"),
  branch: Prisma.raw("p.branch_id"),
  department: Prisma.raw("p.department_id"),
};

const LOAN_STATUS = {
  requested: ["مطلوب", "Requested"],
  approved: ["معتمد", "Approved"],
  rejected: ["مرفوض", "Rejected"],
  cancelled: ["ملغى", "Cancelled"],
  active: ["قائم", "Active"],
  settled: ["مسدد", "Settled"],
} as const;

const loansFrom = (c: RunContext, on: string) => Prisma.sql`
    loan ln
    JOIN loan_type lt ON lt.tenant_id = ln.tenant_id AND lt.id = ln.loan_type_id
    JOIN employee e ON e.tenant_id = ln.tenant_id AND e.id = ln.employee_id AND e.deleted_at IS NULL
    JOIN (${positionsSql(c.tenantId, on)}) p ON p.employee_id = e.id
    ${orgJoins()}`;

const KIND = { loan: ["قرض", "Loan"], advance: ["سلفة", "Advance"] } as const;

export const loanReports: ReportDefinition[] = [
  {
    code: "loans.outstanding",
    area: "loans",
    permission: "report.loan.view",
    module: "loans",
    title: ["القروض القائمة", "Outstanding loans"],
    period: "now",
    columns: [
      C.number,
      C.name,
      C.branch,
      C.department,
      col("loanType", ["نوع القرض", "Loan type"]),
      col("kind", ["الفئة", "Kind"], "text", { values: KIND }),
      col("principal", ["أصل المبلغ (ريال)", "Principal (SAR)"], "money", { total: true }),
      col("repaid", ["المسدد (ريال)", "Repaid (SAR)"], "money", { total: true }),
      col("outstanding", ["المتبقي (ريال)", "Outstanding (SAR)"], "money", { total: true }),
      col("dueInstallments", ["الأقساط المتبقية", "Installments left"], "int", { total: true }),
      col("nextPeriod", ["القسط القادم", "Next installment"]),
    ],
    run: (c) => c.tx.$queryRaw`
      SELECT e.employee_number AS number, ${empName(c)} AS name, ${nameOf(c, "b")} AS branch,
             ${nameOf(c, "d")} AS department, ${nameOf(c, "lt")} AS "loanType", lt.kind::text AS kind,
             ${money(Prisma.sql`ln.principal`)} AS principal,
             ${money(Prisma.sql`ln.principal - coalesce(sum(i.amount) FILTER (WHERE i.status = 'due'), 0)`)} AS repaid,
             ${money(Prisma.sql`coalesce(sum(i.amount) FILTER (WHERE i.status = 'due'), 0)`)} AS outstanding,
             count(i.id) FILTER (WHERE i.status = 'due')::int AS "dueInstallments",
             min(i.period) FILTER (WHERE i.status = 'due') AS "nextPeriod"
        FROM ${loansFrom(c, c.today)}
        JOIN loan_schedule_version sv ON sv.tenant_id = ln.tenant_id AND sv.loan_id = ln.id AND sv.active
        LEFT JOIN loan_installment i ON i.tenant_id = sv.tenant_id AND i.schedule_version_id = sv.id
       WHERE ln.tenant_id = ${c.tenantId}::uuid AND ln.status = 'active' AND ${inScope(c, LOAN_ORG)}
       GROUP BY ln.id, e.employee_number, 2, 3, 4, 5, 6
       ORDER BY e.employee_number, ln.created_at LIMIT ${c.limit}`,
  },
  {
    code: "loans.schedule",
    area: "loans",
    permission: "report.loan.view",
    module: "loans",
    title: ["جدول السداد", "Repayment schedule"],
    period: "range",
    columns: [
      C.period,
      C.number,
      C.name,
      C.department,
      col("loanType", ["نوع القرض", "Loan type"]),
      col("seq", ["رقم القسط", "Installment"], "int"),
      col("amount", ["المبلغ (ريال)", "Amount (SAR)"], "money", { total: true }),
      col("status", ["الحالة", "Status"], "text", {
        values: { due: ["مستحق", "Due"], deducted: ["مستقطع", "Deducted"], settled: ["مسدد", "Settled"] },
      }),
    ],
    run: (c, p) => c.tx.$queryRaw`
      SELECT i.period, e.employee_number AS number, ${empName(c)} AS name, ${nameOf(c, "d")} AS department,
             ${nameOf(c, "lt")} AS "loanType", i.seq, ${money(Prisma.sql`i.amount`)} AS amount, i.status::text AS status
        FROM ${loansFrom(c, p.to)}
        JOIN loan_schedule_version sv ON sv.tenant_id = ln.tenant_id AND sv.loan_id = ln.id AND sv.active
        JOIN loan_installment i ON i.tenant_id = sv.tenant_id AND i.schedule_version_id = sv.id
       WHERE ln.tenant_id = ${c.tenantId}::uuid AND ln.status IN ('active', 'settled')
         AND i.period BETWEEN ${ym(p.from)} AND ${ym(p.to)} AND ${inScope(c, LOAN_ORG)}
       ORDER BY i.period, e.employee_number, i.seq LIMIT ${c.limit}`,
  },
  {
    code: "loans.history",
    area: "loans",
    permission: "report.loan.view",
    module: "loans",
    title: ["سجل القروض", "Loan history"],
    period: "range",
    columns: [
      col("requestedOn", ["تاريخ الطلب", "Requested on"], "date"),
      C.number,
      C.name,
      C.department,
      col("loanType", ["نوع القرض", "Loan type"]),
      col("kind", ["الفئة", "Kind"], "text", { values: KIND }),
      col("principal", ["أصل المبلغ (ريال)", "Principal (SAR)"], "money", { total: true }),
      col("installments", ["عدد الأقساط", "Installments"], "int"),
      col("firstPeriod", ["أول قسط", "First installment"]),
      col("status", ["الحالة", "Status"], "text", { values: LOAN_STATUS }),
      col("disbursedOn", ["تاريخ الصرف", "Disbursed on"], "date"),
      col("settledOn", ["تاريخ السداد", "Settled on"], "date"),
    ],
    run: async (c, p) =>
      (
        await c.tx.$queryRaw<Record<string, unknown>[]>`
        SELECT (ln.created_at AT TIME ZONE 'Asia/Riyadh')::date AS "requestedOn", e.employee_number AS number,
               ${empName(c)} AS name, ${nameOf(c, "d")} AS department, ${nameOf(c, "lt")} AS "loanType",
               lt.kind::text AS kind, ${money(Prisma.sql`ln.principal`)} AS principal, ln.installment_count AS installments,
               ln.first_period AS "firstPeriod", ln.status::text AS status,
               (ln.disbursed_at AT TIME ZONE 'Asia/Riyadh')::date AS "disbursedOn",
               (ln.settled_at AT TIME ZONE 'Asia/Riyadh')::date AS "settledOn"
          FROM ${loansFrom(c, p.to)}
         WHERE ln.tenant_id = ${c.tenantId}::uuid AND ${inScope(c, LOAN_ORG)}
           AND (ln.created_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN ${p.from}::date AND ${p.to}::date
         ORDER BY ln.created_at LIMIT ${c.limit}`
      ).map(
        (r) =>
          ({
            ...r,
            requestedOn: iso(r.requestedOn as Date),
            disbursedOn: iso(r.disbursedOn as Date | null),
            settledOn: iso(r.settledOn as Date | null),
          }) as Row,
      ),
  },
];

const SETTLEMENT_ORG: OrgCols = {
  company: Prisma.raw("fs.company_id"),
  branch: Prisma.raw("p.branch_id"),
  department: Prisma.raw("p.department_id"),
};

export const settlementReports: ReportDefinition[] = [
  {
    code: "settlements.byPeriod",
    area: "settlements",
    permission: "report.payroll.view",
    module: "settlements",
    title: ["المخالصات النهائية حسب الفترة", "Settlements by period"],
    period: "range",
    columns: [
      C.period,
      C.number,
      C.name,
      C.department,
      col("lastWorkingDay", ["آخر يوم عمل", "Last working day"], "date"),
      col("exitType", ["نوع انتهاء الخدمة", "Exit type"], "text", { values: EXIT_TYPE }),
      col("serviceYears", ["سنوات الخدمة", "Years of service"], "dec"),
      col("eosWage", ["أجر نهاية الخدمة (ريال)", "End-of-service wage (SAR)"], "money"),
      col("total", ["الإجمالي (ريال)", "Total (SAR)"], "money", { total: true }),
      col("status", ["الحالة", "Status"], "text", {
        values: { locked: ["مقفلة", "Locked"], paid: ["مدفوعة", "Paid"] },
      }),
    ],
    run: (c, p) => c.tx.$queryRaw`
      SELECT ${period} AS period, e.employee_number AS number, ${empName(c)} AS name, ${nameOf(c, "d")} AS department,
             fs.exit_snapshot->>'lastWorkingDay' AS "lastWorkingDay", fs.exit_snapshot->>'exitType' AS "exitType",
             round(fs.service_years, 2)::float8 AS "serviceYears", ${money(Prisma.sql`fs.eos_wage`)} AS "eosWage",
             ${money(Prisma.sql`fs.total`)} AS total, fs.status::text AS status
        FROM final_settlement fs
        JOIN payroll_period pp ON pp.tenant_id = fs.tenant_id AND pp.id = fs.period_id
        JOIN employee e ON e.tenant_id = fs.tenant_id AND e.id = fs.employee_id
        JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
        ${orgJoins()}
       WHERE fs.tenant_id = ${c.tenantId}::uuid AND fs.status IN ('locked', 'paid')
         AND pp.end_date BETWEEN ${p.from}::date AND ${p.to}::date AND ${inScope(c, SETTLEMENT_ORG)}
       ORDER BY pp.end_date, e.employee_number LIMIT ${c.limit}`,
  },
  {
    code: "settlements.provision",
    area: "settlements",
    permission: "report.payroll.view",
    module: "settlements",
    title: ["مخصص مكافأة نهاية الخدمة", "End-of-service provision"],
    period: "asOf",
    columns: [
      C.number,
      C.name,
      C.branch,
      C.department,
      col("hireDate", ["تاريخ الالتحاق", "Hire date"], "date"),
      col("serviceYears", ["سنوات الخدمة", "Years of service"], "dec"),
      col("wage", ["أجر نهاية الخدمة (ريال)", "End-of-service wage (SAR)"], "money"),
      col("award", ["المكافأة الكاملة (ريال)", "Full award (SAR)"], "money", { total: true }),
      col("resignation", ["عند الاستقالة (ريال)", "On resignation (SAR)"], "money", { total: true }),
    ],
    run: async (c, p) => {
      const people = await c.tx.$queryRaw<
        {
          employeeId: string;
          companyId: string;
          number: string;
          name: string;
          branch: string;
          department: string;
          hireDate: Date;
        }[]
      >`
        SELECT e.id::text AS "employeeId", p.company_id::text AS "companyId", e.employee_number AS number,
               ${empName(c)} AS name, ${nameOf(c, "b")} AS branch, ${nameOf(c, "d")} AS department, ep.hire_date AS "hireDate"
          FROM employee e
          JOIN (${positionsSql(c.tenantId, p.to)}) p ON p.employee_id = e.id
          JOIN employment_period ep ON ep.tenant_id = e.tenant_id AND ep.id = p.period_id
          ${orgJoins()}
         WHERE e.tenant_id = ${c.tenantId}::uuid AND e.deleted_at IS NULL AND ${employedOn(p.to)} AND ${inScope(c)}
         ORDER BY e.employee_number LIMIT ${c.limit}`;
      const provisions = await provisionFor(
        c.tx,
        c.tenantId,
        people.map((x) => ({ employeeId: x.employeeId, companyId: x.companyId, hireDate: iso(x.hireDate)! })),
        p.to,
      );
      const by = new Map(provisions.map((x) => [x.employeeId, x]));
      return people.map((x) => {
        const v = by.get(x.employeeId);
        return {
          number: x.number,
          name: x.name,
          branch: x.branch,
          department: x.department,
          hireDate: iso(x.hireDate),
          serviceYears: v?.service ? new Decimal(v.service.serviceYears).toDecimalPlaces(2).toNumber() : null,
          wage: fix(v?.wage),
          award: fix(v?.award),
          resignation: fix(v?.resignation),
        };
      });
    },
  },
];
