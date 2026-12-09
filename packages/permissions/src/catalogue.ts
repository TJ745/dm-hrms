/**
 * The permission catalogue (PERMISSIONS.md §4): the single source of truth.
 * It is seeded into the `permission` table and checked against it by tests, so it only
 * changes together with a migration or seed run (PERMISSIONS §7.6).
 */

/**
 * Plan modules (feature flags, PRD §4). Every permission belongs to one. `core` is never
 * switched off; the others are enabled by the tenant's plan and per-tenant overrides
 * (Phase 6, `FEATURE_CODES`).
 */
export const MODULES = [
  "core",
  "organization",
  "employees",
  "documents",
  "shifts",
  "attendance",
  "leave",
  "payroll",
  "loans",
  "settlements",
  "engagement",
  "reports",
] as const;
export type ModuleCode = (typeof MODULES)[number];

/** Sensitive groups (PERMISSIONS §3): never implied from outside, off until ticked, every read audited. */
export const SENSITIVE_GROUPS = ["salary", "bank", "identity", "confidential", "payroll", "loans", "audit"] as const;
export type SensitiveGroup = (typeof SENSITIVE_GROUPS)[number];

/** How a permission's target is matched (PERMISSIONS §1, §4.6). */
export type ScopeKind = "assigned" | "self" | "reporting";

export type PermissionDef = {
  module: ModuleCode;
  sensitive?: SensitiveGroup;
  /** Defaults to "assigned": the scope of the role assignment (tenant, company, branch, department). */
  scope?: ScopeKind;
};

const p = (module: ModuleCode, sensitive?: SensitiveGroup): PermissionDef =>
  sensitive ? { module, sensitive } : { module };
const self = (module: ModuleCode): PermissionDef => ({ module, scope: "self" });
const team = (module: ModuleCode): PermissionDef => ({ module, scope: "reporting" });

export const PERMISSIONS = {
  // 4.1 Tenant administration
  "tenant.settings.manage": p("core"),
  "tenant.billing.manage": p("core"),
  "tenant.data.export": p("core"),
  "company.view": p("organization"),
  "company.profile.manage": p("organization"),
  "company.settings.manage": p("organization"),
  "branch.view": p("organization"),
  "branch.manage": p("organization"),
  "kiosk.manage": p("attendance"),
  "org.structure.view": p("organization"),
  "org.structure.manage": p("organization"),
  "org.calendar.view": p("organization"),
  "org.calendar.manage": p("organization"),
  "org.chart.view": p("organization"),
  "user.view": p("core"),
  "user.invite": p("core"),
  "user.manage": p("core"),
  "role.manage": p("core"),
  "role.assign": p("core"),
  "audit.login.view": p("core"),
  "audit.view": p("core", "audit"),
  "workflow.definition.manage": p("core"),
  "workflow.admin": p("core"),
  "announcement.manage": p("engagement"),
  "hr_request.type.manage": p("engagement"),
  "hr_request.view": p("engagement"),
  "hr_request.fulfil": p("engagement"),

  // 4.2 Employees and documents
  "employee.view": p("employees"),
  "employee.create": p("employees"),
  "employee.update": p("employees"),
  "employee.lifecycle.manage": p("employees"),
  "employee.import": p("employees"),
  "employee.salary.view": p("employees", "salary"),
  "employee.salary.manage": p("employees", "salary"),
  "employee.bank.view": p("employees", "bank"),
  "employee.bank.manage": p("employees", "bank"),
  "employee.identity.view": p("employees", "identity"),
  "employee.identity.manage": p("employees", "identity"),
  "document.view": p("documents"),
  "document.upload": p("documents"),
  "document.delete": p("documents"),
  "document.identity.view": p("documents", "identity"),
  "document.confidential.view": p("documents", "confidential"),
  "document.category.manage": p("documents"),

  // 4.3 Time: shifts, attendance, leave
  "shift.manage": p("shifts"),
  "schedule.assign": p("shifts"),
  "schedule.view": p("shifts"),
  "attendance.view": p("attendance"),
  "attendance.manual.create": p("attendance"),
  "attendance.recalculate": p("attendance"),
  "overtime.view": p("attendance"),
  "overtime.manage": p("attendance"),
  "leave.view": p("leave"),
  "leave.calendar.view": p("leave"),
  "leave.request.onbehalf": p("leave"),
  "leave.type.manage": p("leave"),
  "leave.policy.manage": p("leave"),
  "leave.balance.adjust": p("leave"),

  // 4.4 Money
  "payroll.view": p("payroll", "payroll"),
  "payroll.setup.manage": p("payroll", "payroll"),
  "payroll.input.manage": p("payroll", "payroll"),
  "payroll.run.process": p("payroll", "payroll"),
  "payroll.run.lock": p("payroll", "payroll"),
  "payroll.adjustment.manage": p("payroll", "payroll"),
  "payroll.export.payment": p("payroll", "payroll"),
  "loan.view": p("loans", "loans"),
  "loan.manage": p("loans", "loans"),
  "loan.type.manage": p("loans"),
  "settlement.view": p("settlements", "loans"),
  "settlement.calculate": p("settlements", "loans"),
  "settlement.override": p("settlements", "loans"),
  "eos.ruleset.manage": p("settlements"),

  // 4.5 Reports
  "report.employee.view": p("reports"),
  "report.attendance.view": p("reports"),
  "report.leave.view": p("reports"),
  "report.payroll.view": p("reports", "payroll"),
  "report.loan.view": p("reports", "loans"),
  "report.turnover.view": p("reports"),
  "report.analytics.view": p("reports"),
  "report.export": p("reports"),

  // 4.6 Implicit scopes
  "self.profile.view": self("core"),
  "self.profile.request_change": self("employees"),
  "self.attendance.punch": self("attendance"),
  "self.attendance.view": self("attendance"),
  "self.attendance.correction": self("attendance"),
  "self.leave.view": self("leave"),
  "self.leave.request": self("leave"),
  "self.payslip.view": self("payroll"),
  "self.document.view": self("documents"),
  "self.document.upload_requested": self("documents"),
  "self.loan.view": self("loans"),
  "self.loan.request": self("loans"),
  "self.hr_request.submit": self("engagement"),
  "self.delegation.manage": self("core"),
  "team.dashboard.view": team("core"),
  "team.employee.view": team("employees"),
  "team.attendance.view": team("attendance"),
  "team.leave.view": team("leave"),
  "team.schedule.view": team("shifts"),
  "team.report.view": team("reports"),
} as const satisfies Record<string, PermissionDef>;

export type PermissionCode = keyof typeof PERMISSIONS;
export const PERMISSION_CODES = Object.keys(PERMISSIONS) as PermissionCode[];

export function isPermissionCode(value: string): value is PermissionCode {
  return Object.hasOwn(PERMISSIONS, value);
}

export function permissionDef(code: PermissionCode): PermissionDef {
  return PERMISSIONS[code];
}

/**
 * `implies` (PERMISSIONS §4): every `.manage` implies the matching `.view`, and the
 * catalogue lists a few more. Implication never crosses into a sensitive group from outside
 * it (PERMISSIONS §3), which the tests check.
 */
export const IMPLIES: Partial<Record<PermissionCode, readonly PermissionCode[]>> = {
  // Read-only organization pages (D48).
  "company.profile.manage": ["company.view"],
  "company.settings.manage": ["company.view"],
  "branch.manage": ["branch.view"],
  "org.structure.manage": ["org.structure.view"],
  "org.calendar.manage": ["org.calendar.view"],
  "user.invite": ["user.view"],
  "user.manage": ["user.view"],
  "role.assign": ["user.view"],
  "employee.create": ["employee.view"],
  "employee.update": ["employee.view"],
  "employee.lifecycle.manage": ["employee.view"],
  "employee.import": ["employee.view"],
  "employee.salary.manage": ["employee.salary.view"],
  "employee.bank.manage": ["employee.bank.view"],
  "employee.identity.manage": ["employee.identity.view"],
  "document.upload": ["document.view"],
  "document.delete": ["document.view"],
  "schedule.assign": ["schedule.view"],
  "shift.manage": ["schedule.view"],
  "attendance.manual.create": ["attendance.view"],
  "attendance.recalculate": ["attendance.view"],
  "overtime.manage": ["overtime.view"],
  "leave.request.onbehalf": ["leave.view"],
  "leave.balance.adjust": ["leave.view"],
  "payroll.setup.manage": ["payroll.view"],
  "payroll.input.manage": ["payroll.view"],
  "payroll.run.process": ["payroll.view"],
  "payroll.run.lock": ["payroll.view"],
  "payroll.adjustment.manage": ["payroll.view"],
  "payroll.export.payment": ["payroll.view"],
  "loan.manage": ["loan.view"],
  "settlement.calculate": ["settlement.view"],
  "settlement.override": ["settlement.view"],
  "hr_request.fulfil": ["hr_request.view"],
};

/**
 * The tenant-wide permissions that cover each "team" (reporting-line) permission. Holding all of
 * them at tenant scope means a grantor already sees more than the grantee will, so granting the
 * team permission is not escalation (PERMISSIONS §7.1).
 */
export const REPORTING_COVERED_BY = {
  "team.dashboard.view": ["employee.view", "attendance.view", "leave.view"],
  "team.employee.view": ["employee.view"],
  "team.attendance.view": ["attendance.view"],
  "team.leave.view": ["leave.view"],
  "team.schedule.view": ["schedule.view"],
  "team.report.view": ["report.employee.view", "report.attendance.view", "report.leave.view"],
} as const satisfies Partial<Record<PermissionCode, readonly PermissionCode[]>>;

/** A set of codes plus everything they imply, transitively. */
export function expandImplied(codes: Iterable<PermissionCode>): Set<PermissionCode> {
  const out = new Set<PermissionCode>();
  const stack = [...codes];
  while (stack.length > 0) {
    const code = stack.pop()!;
    if (out.has(code)) continue;
    out.add(code);
    for (const implied of IMPLIES[code] ?? []) stack.push(implied);
  }
  return out;
}
