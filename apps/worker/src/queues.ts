// Queue catalogue (API_AND_SERVER_ACTIONS §7). Queues are added with the module that owns them.
export const QUEUES = {
  /** Proves the scheduler and workers are alive. Runs every minute. */
  heartbeat: "system.heartbeat",
  /** Outbox `email.send` events: render and send one email (ADR-0007). */
  email: "notify.email",
  /** Outbox `notification.created` and `session.revoked` events: tell the realtime server. */
  realtime: "notify.realtime",
  /** The hourly billing run: trials, renewals, cancellations, dunning (Phase 6). */
  billingTick: "billing.tick",
  /** Daily usage snapshots (PRD §4). */
  billingUsage: "billing.usage",
  /** Sign and clear pending documents with ZATCA, one at a time, in order (D35). */
  zatca: "billing.zatca",
  /** A cleared document: render its PDF and email it. */
  billingDocument: "billing.document",
  /** Daily: abandoned uploads and the objects of deleted files (Phase 7). */
  filesCleanup: "files.cleanup",
  /** Daily: cancelled tenants past their 90-day export window are purged (Phase 17, Q12). */
  tenantPurge: "tenants.purge",
  /** Daily: employee statuses from their dates (Phase 8). */
  employeeStatus: "employees.status",
  /** Daily: document expiry and probation reminders (Phase 8, MODULES F AC2). */
  reminders: "employees.reminders",
  /** Hourly: attendance days past their close time are closed (Phase 9, CALCULATIONS §4.1). */
  attendanceClose: "attendance.close",
  /** Nightly: leave accrual, year end, carried-day expiry and balance reconciliation (Phase 10). */
  leaveDaily: "leave.daily",
  /** Outbox `payroll.calculate`: calculate a payroll run (Phase 11). */
  payrollCalculate: "payroll.calculate",
  /** Outbox `payroll.payslips`: render a locked run's payslip PDFs (Phase 11). */
  payslips: "payroll.payslips",
  /** Outbox `settlement.statement`: render a locked final settlement's statement PDF (Phase 12). */
  settlementStatement: "settlement.statement",
  /** Every minute: notify the audience of announcements whose publish time has come (Phase 13). */
  announcements: "engagement.announcements",
  /** Outbox `notification.created`: realtime nudge, then email and push by preference (Phase 14). */
  deliver: "notify.deliver",
  /** Every 15 minutes: Expo push receipts (Phase 14, D72). */
  pushReceipts: "notify.push-receipts",
  /** Every 5 minutes: delegations starting, approval reminders and escalation (Phase 14). */
  workflowSla: "workflow.sla",
  /** Outbox `report.export_requested`: build a report's Excel or PDF file as the member (Phase 16, D79). */
  exportBuild: "export.build",
  /** Hourly: report exports past their 7 days expire and their files are deleted (D79). */
  exportExpire: "export.expire",
  /** Jobs that failed every retry, kept for inspection. */
  deadLetter: "system.dead-letter",
} as const;

/** Which queue handles each outbox event type. Unknown types stay in the outbox with an error. */
export const OUTBOX_ROUTES: Record<string, string> = {
  "email.send": QUEUES.email,
  "notification.created": QUEUES.deliver,
  "session.revoked": QUEUES.realtime,
  "billing.zatca_submit": QUEUES.zatca,
  "billing.document_cleared": QUEUES.billingDocument,
  "payroll.calculate": QUEUES.payrollCalculate,
  "payroll.payslips": QUEUES.payslips,
  "settlement.statement": QUEUES.settlementStatement,
  "report.export_requested": QUEUES.exportBuild,
};

/** Tenant schedules are evaluated in each tenant's time zone; system jobs use Riyadh time (D3). */
export const SYSTEM_TZ = "Asia/Riyadh";
