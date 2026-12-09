import { PERMISSION_CODES, type PermissionCode } from "./catalogue";

/**
 * Default role templates (PERMISSIONS.md §6, PRD §2.2). Tenants get editable copies at
 * signup. The Account Owner role is the exception: it always holds every tenant permission
 * and can't be edited, so "at least one active owner" (§7.2) always means full control.
 */
export const ROLE_TEMPLATE_CODES = [
  "account_owner",
  "hr_admin",
  "hr_officer",
  "payroll_officer",
  "finance_approver",
  "manager",
  "employee",
  "auditor",
] as const;
export type RoleTemplateCode = (typeof ROLE_TEMPLATE_CODES)[number];

export type RoleTemplate = {
  code: RoleTemplateCode;
  nameAr: string;
  nameEn: string;
  /** The scope suggested when the role is assigned (§6 "Default scope"). */
  defaultScope: "tenant" | "company";
  /** Sensitive permissions in this role apply only when the assignment opts in (§6 Auditor, Q11). */
  sensitiveOptIn: boolean;
  isOwnerRole: boolean;
  permissions: readonly PermissionCode[];
};

/** Every permission a tenant role can hold (platform permissions are not in this catalogue). */
const ALL = PERMISSION_CODES;

const SELF_ALL: PermissionCode[] = [
  "self.profile.view",
  "self.profile.request_change",
  "self.attendance.punch",
  "self.attendance.view",
  "self.attendance.correction",
  "self.leave.view",
  "self.leave.request",
  "self.payslip.view",
  "self.document.view",
  "self.document.upload_requested",
  "self.loan.view",
  "self.loan.request",
  "self.hr_request.submit",
];

const TEAM_ALL: PermissionCode[] = [
  "team.dashboard.view",
  "team.employee.view",
  "team.attendance.view",
  "team.leave.view",
  "team.schedule.view",
  "team.report.view",
];

/** Read-only organization pages (D48): companies, branches, structure and calendars. */
const ORG_VIEW: PermissionCode[] = ["company.view", "branch.view", "org.structure.view", "org.calendar.view"];

const HR_ADMIN: PermissionCode[] = [
  "tenant.settings.manage",
  "company.profile.manage",
  "company.settings.manage",
  "branch.manage",
  "kiosk.manage",
  "org.structure.manage",
  "org.calendar.manage",
  "org.chart.view",
  "user.view",
  "user.invite",
  "user.manage",
  "role.manage",
  "role.assign",
  "audit.login.view",
  "audit.view",
  "workflow.definition.manage",
  "workflow.admin",
  "employee.view",
  "employee.create",
  "employee.update",
  "employee.lifecycle.manage",
  "employee.import",
  "employee.salary.manage",
  "employee.bank.manage",
  "employee.identity.manage",
  "document.view",
  "document.upload",
  "document.delete",
  "document.identity.view",
  "document.confidential.view",
  "document.category.manage",
  "shift.manage",
  "schedule.assign",
  "attendance.manual.create",
  "attendance.recalculate",
  "overtime.manage",
  "leave.type.manage",
  "leave.policy.manage",
  "leave.calendar.view",
  "leave.request.onbehalf",
  "leave.balance.adjust",
  "payroll.view",
  "loan.view",
  "settlement.view",
  "announcement.manage",
  "hr_request.type.manage",
  "hr_request.fulfil",
  "report.employee.view",
  "report.attendance.view",
  "report.leave.view",
  "report.payroll.view",
  "report.loan.view",
  "report.turnover.view",
  "report.analytics.view",
  "report.export",
];

const HR_OFFICER: PermissionCode[] = [
  "org.chart.view",
  ...ORG_VIEW,
  "employee.view",
  "employee.create",
  "employee.update",
  "employee.lifecycle.manage",
  "employee.import",
  "employee.identity.manage",
  "document.view",
  "document.upload",
  "document.delete",
  "document.identity.view",
  "shift.manage",
  "schedule.assign",
  "attendance.manual.create",
  "attendance.recalculate",
  "overtime.manage",
  "leave.calendar.view",
  "leave.request.onbehalf",
  "leave.balance.adjust",
  "announcement.manage",
  "hr_request.fulfil",
  "report.employee.view",
  "report.attendance.view",
  "report.leave.view",
];

const PAYROLL_OFFICER: PermissionCode[] = [
  "org.chart.view",
  ...ORG_VIEW,
  "employee.view",
  "employee.salary.manage",
  "employee.bank.manage",
  "document.view",
  "schedule.view",
  "attendance.view",
  "overtime.view",
  "leave.view",
  "leave.calendar.view",
  "payroll.setup.manage",
  "payroll.input.manage",
  "payroll.run.process",
  "payroll.run.lock",
  "payroll.adjustment.manage",
  "payroll.export.payment",
  "loan.manage",
  "loan.type.manage",
  "settlement.calculate",
  "settlement.override",
  "eos.ruleset.manage",
  "report.payroll.view",
  "report.loan.view",
  "report.employee.view",
];

const FINANCE_APPROVER: PermissionCode[] = [
  "org.chart.view",
  ...ORG_VIEW,
  "employee.view",
  "employee.salary.view",
  "attendance.view",
  "overtime.view",
  "payroll.view",
  "loan.view",
  "settlement.view",
  "report.payroll.view",
  "report.loan.view",
];

const MANAGER: PermissionCode[] = ["org.chart.view", ...TEAM_ALL, ...SELF_ALL, "self.delegation.manage"];

const EMPLOYEE: PermissionCode[] = ["org.chart.view", ...SELF_ALL];

/** Auditor (Q11): read-only. Sensitive views are in the role but apply only when the assignment opts in. */
const AUDITOR: PermissionCode[] = [
  "org.chart.view",
  ...ORG_VIEW,
  "user.view",
  "audit.login.view",
  "audit.view",
  "employee.view",
  "document.view",
  "schedule.view",
  "attendance.view",
  "overtime.view",
  "leave.view",
  "leave.calendar.view",
  "hr_request.view",
  "employee.salary.view",
  "employee.bank.view",
  "employee.identity.view",
  "payroll.view",
  "loan.view",
  "settlement.view",
  "report.employee.view",
  "report.attendance.view",
  "report.leave.view",
  "report.turnover.view",
  "report.analytics.view",
];

export const ROLE_TEMPLATES: Record<RoleTemplateCode, RoleTemplate> = {
  account_owner: {
    code: "account_owner",
    nameAr: "مالك الحساب",
    nameEn: "Account Owner",
    defaultScope: "tenant",
    sensitiveOptIn: false,
    isOwnerRole: true,
    permissions: ALL,
  },
  hr_admin: {
    code: "hr_admin",
    nameAr: "مسؤول الموارد البشرية",
    nameEn: "HR Administrator",
    defaultScope: "tenant",
    sensitiveOptIn: false,
    isOwnerRole: false,
    permissions: HR_ADMIN,
  },
  hr_officer: {
    code: "hr_officer",
    nameAr: "موظف الموارد البشرية",
    nameEn: "HR Officer",
    defaultScope: "company",
    sensitiveOptIn: false,
    isOwnerRole: false,
    permissions: HR_OFFICER,
  },
  payroll_officer: {
    code: "payroll_officer",
    nameAr: "مسؤول الرواتب",
    nameEn: "Payroll Officer",
    defaultScope: "company",
    sensitiveOptIn: false,
    isOwnerRole: false,
    permissions: PAYROLL_OFFICER,
  },
  finance_approver: {
    code: "finance_approver",
    nameAr: "معتمد مالي",
    nameEn: "Finance Approver",
    defaultScope: "company",
    sensitiveOptIn: false,
    isOwnerRole: false,
    permissions: FINANCE_APPROVER,
  },
  manager: {
    code: "manager",
    nameAr: "مدير",
    nameEn: "Manager",
    defaultScope: "tenant",
    sensitiveOptIn: false,
    isOwnerRole: false,
    permissions: MANAGER,
  },
  employee: {
    code: "employee",
    nameAr: "موظف",
    nameEn: "Employee",
    defaultScope: "tenant",
    sensitiveOptIn: false,
    isOwnerRole: false,
    permissions: EMPLOYEE,
  },
  auditor: {
    code: "auditor",
    nameAr: "مدقق (قراءة فقط)",
    nameEn: "Auditor (read-only)",
    defaultScope: "tenant",
    sensitiveOptIn: true,
    isOwnerRole: false,
    permissions: AUDITOR,
  },
};
