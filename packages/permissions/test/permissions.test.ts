import { describe, expect, it } from "vitest";
import {
  type Access,
  can,
  expandImplied,
  type Grant,
  hasPermission,
  IMPLIES,
  MODULES,
  PERMISSION_CODES,
  type PermissionCode,
  permissionDef,
  resolveAccess,
  ROLE_TEMPLATES,
  scopeFilter,
  ungrantable,
} from "../src";

const COMPANY_A = "00000000-0000-7000-8000-00000000000a";
const COMPANY_B = "00000000-0000-7000-8000-00000000000b";
const BRANCH_X = "00000000-0000-7000-8000-0000000000b1";
const DEPT_PARENT = "00000000-0000-7000-8000-0000000000d1";
const DEPT_CHILD = "00000000-0000-7000-8000-0000000000d2";
const ME = "00000000-0000-7000-8000-0000000000e1";
const OTHER = "00000000-0000-7000-8000-0000000000e2";

const grant = (
  permissions: PermissionCode[],
  scope: Grant["scope"] = { type: "tenant" },
  extra?: Partial<Grant>,
): Grant => ({
  roleId: "r",
  permissions,
  scope,
  sensitiveOptIn: false,
  includeSensitive: true,
  ...extra,
});

const access = (
  grants: Grant[],
  opts: { isOwner?: boolean; employeeId?: string | null; modules?: string[] } = {},
): Access =>
  resolveAccess({
    isOwner: opts.isOwner ?? false,
    employeeId: opts.employeeId ?? null,
    enabledModules: (opts.modules ?? MODULES) as (typeof MODULES)[number][],
    grants,
  });

describe("catalogue", () => {
  it("uses module.resource.action codes", () => {
    for (const code of PERMISSION_CODES) expect(code).toMatch(/^[a-z_]+(\.[a-z_]+){1,2}$/);
  });

  it("only implies known codes, and never crosses into a sensitive group from outside it", () => {
    for (const [from, tos] of Object.entries(IMPLIES) as [PermissionCode, PermissionCode[]][]) {
      for (const to of tos) {
        expect(PERMISSION_CODES).toContain(to);
        const target = permissionDef(to).sensitive;
        if (target) expect(permissionDef(from).sensitive).toBe(target);
      }
    }
  });

  it("makes every .manage imply its .view when that view exists", () => {
    for (const code of PERMISSION_CODES) {
      if (!code.endsWith(".manage")) continue;
      const view = code.replace(/\.manage$/, ".view") as PermissionCode;
      if (PERMISSION_CODES.includes(view)) expect(expandImplied([code]).has(view)).toBe(true);
    }
  });
});

describe("role templates", () => {
  it("contain only catalogue codes, without duplicates", () => {
    for (const t of Object.values(ROLE_TEMPLATES)) {
      for (const code of t.permissions) expect(PERMISSION_CODES).toContain(code);
      expect(new Set(t.permissions).size).toBe(t.permissions.length);
    }
  });

  it("give the account owner every permission and nobody else the owner flag", () => {
    expect(new Set(ROLE_TEMPLATES.account_owner.permissions)).toEqual(new Set(PERMISSION_CODES));
    expect(
      Object.values(ROLE_TEMPLATES)
        .filter((t) => t.isOwnerRole)
        .map((t) => t.code),
    ).toEqual(["account_owner"]);
  });

  it("keep the matrix's sensitive boundaries (PERMISSIONS §6)", () => {
    const has = (code: keyof typeof ROLE_TEMPLATES, p: PermissionCode) =>
      expandImplied(ROLE_TEMPLATES[code].permissions).has(p);
    expect(has("hr_officer", "employee.salary.view")).toBe(false);
    expect(has("hr_officer", "employee.identity.view")).toBe(true);
    expect(has("payroll_officer", "employee.bank.view")).toBe(true);
    expect(has("payroll_officer", "employee.identity.view")).toBe(false);
    expect(has("finance_approver", "employee.salary.manage")).toBe(false);
    expect(has("hr_admin", "tenant.billing.manage")).toBe(false);
    expect(has("hr_admin", "payroll.run.lock")).toBe(false);
    expect(has("manager", "employee.view")).toBe(false);
    expect(has("employee", "user.view")).toBe(false);
    for (const code of ROLE_TEMPLATES.auditor.permissions) expect(code).toMatch(/\.view$/);
  });
});

describe("can()", () => {
  it("allows a tenant-scoped grant everywhere and denies what isn't held", () => {
    const a = access([grant(["employee.view"])]);
    expect(can(a, "employee.view", { companyId: COMPANY_A })).toBe(true);
    expect(can(a, "employee.update", { companyId: COMPANY_A })).toBe(false);
  });

  it("limits company, branch and department scopes to their targets", () => {
    const a = access([
      grant(["employee.view"], { type: "company", companyId: COMPANY_A }),
      grant(["document.view"], { type: "branch", branchId: BRANCH_X }),
      grant(["leave.view"], { type: "department", departmentId: DEPT_PARENT }),
    ]);
    expect(can(a, "employee.view", { companyId: COMPANY_A })).toBe(true);
    expect(can(a, "employee.view", { companyId: COMPANY_B })).toBe(false);
    expect(can(a, "employee.view", {})).toBe(false);
    expect(can(a, "document.view", { companyId: COMPANY_A, branchId: BRANCH_X })).toBe(true);
    expect(can(a, "document.view", { companyId: COMPANY_A, branchId: "other" })).toBe(false);
    expect(can(a, "leave.view", { departmentPath: [DEPT_CHILD, DEPT_PARENT] })).toBe(true);
    expect(can(a, "leave.view", { departmentPath: ["elsewhere"] })).toBe(false);
  });

  it("applies implied permissions within the same scope only", () => {
    const a = access([grant(["employee.update"], { type: "company", companyId: COMPANY_A })]);
    expect(can(a, "employee.view", { companyId: COMPANY_A })).toBe(true);
    expect(can(a, "employee.view", { companyId: COMPANY_B })).toBe(false);
  });

  it("matches self and reporting-line permissions on the employee, not the scope", () => {
    const a = access([grant([...ROLE_TEMPLATES.manager.permissions])], { employeeId: ME });
    expect(can(a, "self.payslip.view", { employeeId: ME })).toBe(true);
    expect(can(a, "self.payslip.view", { employeeId: OTHER })).toBe(false);
    expect(can(a, "team.leave.view", { employeeId: OTHER, inReportingLine: true })).toBe(true);
    expect(can(a, "team.leave.view", { employeeId: OTHER, inReportingLine: false })).toBe(false);
    const noEmployee = access([grant(["self.payslip.view"])], { employeeId: null });
    expect(can(noEmployee, "self.payslip.view", { employeeId: ME })).toBe(false);
  });

  it("ignores permissions of modules the plan doesn't include, except core", () => {
    const a = access([grant(["payroll.view", "user.view"])], { modules: ["core", "employees"] });
    expect(hasPermission(a, "payroll.view")).toBe(false);
    expect(hasPermission(a, "user.view")).toBe(true);
  });

  it("drops sensitive permissions of an opt-in role unless the assignment includes them", () => {
    const auditor = (includeSensitive: boolean) =>
      access([
        grant([...ROLE_TEMPLATES.auditor.permissions], { type: "tenant" }, { sensitiveOptIn: true, includeSensitive }),
      ]);
    expect(hasPermission(auditor(false), "employee.view")).toBe(true);
    expect(hasPermission(auditor(false), "employee.salary.view")).toBe(false);
    expect(hasPermission(auditor(false), "audit.view")).toBe(false);
    expect(hasPermission(auditor(true), "employee.salary.view")).toBe(true);
  });
});

describe("scopeFilter()", () => {
  it("returns all, some, self, reporting or none", () => {
    expect(scopeFilter(access([grant(["employee.view"])]), "employee.view")).toEqual({ kind: "all" });
    expect(
      scopeFilter(
        access([
          grant(["employee.view"], { type: "company", companyId: COMPANY_A }),
          grant(["employee.view"], { type: "branch", branchId: BRANCH_X }),
          grant(["employee.view"], { type: "department", departmentId: DEPT_PARENT }),
          grant(["document.view"], { type: "company", companyId: COMPANY_B }),
        ]),
        "employee.view",
      ),
    ).toEqual({ kind: "some", companyIds: [COMPANY_A], branchIds: [BRANCH_X], departmentIds: [DEPT_PARENT] });
    expect(scopeFilter(access([grant(["self.leave.view"])], { employeeId: ME }), "self.leave.view")).toEqual({
      kind: "self",
      employeeId: ME,
    });
    expect(scopeFilter(access([grant(["team.leave.view"])]), "team.leave.view")).toEqual({ kind: "reporting" });
    expect(scopeFilter(access([]), "employee.view")).toEqual({ kind: "none" });
  });
});

describe("ungrantable() — no privilege escalation", () => {
  it("lets owners grant anything", () => {
    expect(ungrantable(access([], { isOwner: true }), PERMISSION_CODES, { tenantWide: true })).toEqual([]);
  });

  it("refuses permissions the grantor doesn't hold, including implied ones", () => {
    const hr = access([grant(["user.invite", "employee.view"])]);
    expect(ungrantable(hr, ["employee.view"], { tenantWide: true })).toEqual([]);
    expect(ungrantable(hr, ["employee.update"], { tenantWide: true })).toEqual(["employee.update"]);
    expect(ungrantable(hr, ["employee.salary.manage"], { tenantWide: true }).sort()).toEqual(
      ["employee.salary.manage", "employee.salary.view"].sort(),
    );
  });

  it("refuses a scope wider than the grantor's", () => {
    const companyHr = access([grant(["employee.view"], { type: "company", companyId: COMPANY_A })]);
    expect(ungrantable(companyHr, ["employee.view"], { tenantWide: true })).toEqual(["employee.view"]);
    expect(ungrantable(companyHr, ["employee.view"], { companyId: COMPANY_A, branchId: BRANCH_X })).toEqual([]);
    expect(ungrantable(companyHr, ["employee.view"], { companyId: COMPANY_B })).toEqual(["employee.view"]);
  });

  it("lets any grantor give self-service permissions: they reach only the grantee's own record", () => {
    const hr = access([grant(["role.assign"])]);
    const selfCodes = PERMISSION_CODES.filter((c) => c.startsWith("self."));
    expect(ungrantable(hr, selfCodes, { tenantWide: true })).toEqual([]);
  });

  it("allows team permissions only to holders of the same code or tenant-wide cover", () => {
    const none = access([grant(["role.assign"])]);
    expect(ungrantable(none, ["team.employee.view"], { tenantWide: true })).toEqual(["team.employee.view"]);
    const manager = access([grant(["team.employee.view"])]);
    expect(ungrantable(manager, ["team.employee.view"], { tenantWide: true })).toEqual([]);
    const tenantHr = access([grant(["employee.view", "attendance.view"])]);
    expect(ungrantable(tenantHr, ["team.employee.view", "team.attendance.view"], { tenantWide: true })).toEqual([]);
    expect(ungrantable(tenantHr, ["team.dashboard.view"], { tenantWide: true })).toEqual(["team.dashboard.view"]);
    const companyHr = access([grant(["employee.view"], { type: "company", companyId: COMPANY_A })]);
    expect(ungrantable(companyHr, ["team.employee.view"], { companyId: COMPANY_A })).toEqual(["team.employee.view"]);
  });

  it("lets the HR admin template grant every default role except owner and payroll officer", () => {
    const hr = access([grant([...ROLE_TEMPLATES.hr_admin.permissions])]);
    const blocked = Object.entries(ROLE_TEMPLATES)
      .filter(([, t]) => ungrantable(hr, t.permissions, { tenantWide: true }).length > 0)
      .map(([code]) => code)
      .sort();
    expect(blocked).toEqual(["account_owner", "payroll_officer"]);
  });
});
