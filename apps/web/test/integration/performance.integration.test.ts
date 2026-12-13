// Phase 17: the payroll target of NFR 12.4 ("payroll for 1,000 employees in under 60 s as a
// background job") against the real database. One employee is hired and paid through the DAL;
// SQL copies their rows to 999 more, so the setup takes seconds rather than a thousand hires.
// The run then goes through the engine exactly as the worker runs it.
import { calculateRun } from "@dmhr/attendance";
import { type Tx, withTenant } from "@dmhr/database";
import { hireInput } from "@dmhr/validation";
import { afterAll, describe, expect, it } from "vitest";
import "@/server/dal/subjects";
import { hireEmployee } from "@/server/dal/employees/employees";
import { saveBranch } from "@/server/dal/organization/branches";
import { saveCompany } from "@/server/dal/organization/companies";
import { saveDepartment } from "@/server/dal/organization/structure";
import { createRun, requestCalculation } from "@/server/dal/payroll/runs";
import { setSalary, setSiMembership } from "@/server/dal/payroll/salary";
import { listComponents, listStructures } from "@/server/dal/payroll/setup";
import { addMember, closeClients, contextFor, createTenant, db, ownerContext, platformClient } from "./fixtures";

afterAll(closeClients);

const TZ = "Asia/Riyadh";
const EMPLOYEES = 1_000;
const TARGET_MS = 60_000;
const ADDRESS = { street: null, building: null, district: null, city: "Riyadh", postalCode: null };
const thisPeriod = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date()).slice(0, 7);

/**
 * Copies every row of `table` that belongs to the template employee, once for each copy in the
 * temporary `perf_copy` map, with the given columns replaced (SQL expressions over `m`, the
 * map row). Column lists come from the table itself, so the copy follows the schema.
 */
function copyRows(table: string, where: string, replace: Record<string, string>) {
  const patch = Object.entries(replace)
    .map(([column, expr]) => `'${column}', ${expr}`)
    .join(", ");
  return `INSERT INTO ${table}
    SELECT (jsonb_populate_record(NULL::${table}, to_jsonb(src) || jsonb_build_object(${patch}))).*
    FROM ${table} src CROSS JOIN perf_copy m WHERE ${where}`;
}

describe("NFR 12.4: payroll for 1,000 employees", () => {
  it(`calculates a ${EMPLOYEES}-employee run in under 60 seconds`, { timeout: 600_000 }, async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const n = String(Date.now() % 1_000_000).padStart(6, "0");
    const { companyId } = await saveCompany(db(), owner, {
      nameAr: "شركة الأداء",
      nameEn: "Performance Co",
      crNumber: `42${n}01`,
      vatNumber: null,
      address: ADDRESS,
      timezone: TZ,
      workWeek: [0, 1, 2, 3, 4, 5, 6],
      fiscalYearStartMonth: 1,
      employeeNumberPrefix: "PF",
      employeeNumberPadding: 5,
      employeeNumberNext: 1,
    });
    const { branchId } = await saveBranch(db(), owner, {
      companyId,
      code: "HQ",
      nameAr: "المقر",
      nameEn: "HQ",
      timezone: null,
      address: ADDRESS,
      workCalendarId: null,
    });
    const { departmentId } = await saveDepartment(db(), owner, {
      companyId,
      parentId: null,
      code: "OPS",
      nameAr: "العمليات",
      nameEn: "Operations",
    });
    const { employeeId } = await hireEmployee(
      db(),
      owner,
      hireInput.parse({
        firstNameAr: "سالم",
        familyNameAr: "الأداء",
        firstNameEn: "Salem",
        familyNameEn: "Performance",
        gender: "male",
        nationality: "SA",
        address: {},
        companyId,
        branchId,
        departmentId,
        hireDate: "2020-01-01",
      }),
    );
    const hr = await contextFor((await addMember(t, ["hr_admin"], { name: "HR Admin" })).userId, t.slug);
    const po = await contextFor((await addMember(t, ["payroll_officer"], { name: "Payroll" })).userId, t.slug);
    await setSiMembership(db(), hr, { employeeId, siRegisteredOn: "2020-01-01", siExempt: false });
    const standard = (await listStructures(db(), hr, companyId)).find((x) => x.code === "STANDARD")!;
    const basic = (await listComponents(db(), po, companyId)).find((c) => c.code === "BASIC")!;
    await setSalary(db(), hr, {
      employeeId,
      effectiveFrom: "2020-01-01",
      structureId: standard.id,
      reason: "Contract",
      lines: [{ componentId: basic.id, amount: "10000" }],
    } as never);

    // 999 copies of the employee's rows, in one transaction.
    await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, async (tx) => {
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE perf_copy ON COMMIT DROP AS
        SELECT i, gen_random_uuid() AS employee_id, gen_random_uuid() AS period_id,
               gen_random_uuid() AS salary_id
        FROM generate_series(2, ${EMPLOYEES}) AS i`);
      const own = `src.tenant_id = '${t.tenantId}' AND src.employee_id = '${employeeId}'`;
      await tx.$executeRawUnsafe(
        copyRows("employee", `src.tenant_id = '${t.tenantId}' AND src.id = '${employeeId}'`, {
          id: "m.employee_id",
          employee_number: `'PF' || lpad(m.i::text, 5, '0')`,
        }),
      );
      await tx.$executeRawUnsafe(
        copyRows("employment_period", own, { id: "m.period_id", employee_id: "m.employee_id" }),
      );
      await tx.$executeRawUnsafe(
        copyRows("employment_record", own, {
          id: "gen_random_uuid()",
          employee_id: "m.employee_id",
          period_id: "m.period_id",
          event_id: "NULL",
        }),
      );
      await tx.$executeRawUnsafe(
        copyRows("contract", own, {
          id: "gen_random_uuid()",
          employee_id: "m.employee_id",
          period_id: "m.period_id",
        }),
      );
      await tx.$executeRawUnsafe(copyRows("employee_salary", own, { id: "m.salary_id", employee_id: "m.employee_id" }));
      await tx.$executeRawUnsafe(
        copyRows(
          "employee_salary_line",
          `src.tenant_id = '${t.tenantId}' AND src.salary_id =
             (SELECT id FROM employee_salary WHERE tenant_id = '${t.tenantId}' AND employee_id = '${employeeId}')`,
          { id: "gen_random_uuid()", salary_id: "m.salary_id" },
        ),
      );
    });

    const { id: runId } = await createRun(db(), po, { companyId, period: thisPeriod(), type: "regular", note: null });
    await requestCalculation(db(), po, runId);
    const started = performance.now();
    const result = await calculateRun(
      <T>(fn: (tx: Tx) => Promise<T>) =>
        platformClient().$transaction((tx) => fn(tx as Tx), { timeout: 300_000, maxWait: 30_000 }),
      t.tenantId,
      runId,
    );
    const elapsed = performance.now() - started;
    console.info(`payroll: ${result.employees} employees in ${Math.round(elapsed)} ms`);

    expect(result).toEqual({ status: "calculated", employees: EMPLOYEES });
    const run = await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
      tx.payrollRun.findUniqueOrThrow({ where: { id: runId } }),
    );
    // Every copy earns what the template does (PAY-01: 10,000 + 2,500 housing + 1,000 transport).
    expect(run.totalGross.toFixed(2)).toBe((13_500 * EMPLOYEES).toFixed(2));
    expect(elapsed).toBeLessThan(TARGET_MS);
  });
});
