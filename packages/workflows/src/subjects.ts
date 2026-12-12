/**
 * The subjects that go through approval (MODULES O "Subjects in v1"), with what the designer
 * may test in a condition and who may stand in for an approver.
 *
 * - `attributes`: the subject attributes the module passes to `startWorkflow`, offered by the
 *   designer for definition conditions and step skip rules. IDs (company, branch) are left out:
 *   a definition is chosen per company, and IDs aren't meaningful to type in.
 * - `sensitive`: the view permission a delegate must already hold, at the subject's company,
 *   before an approver's tasks of this type can go to them (D69). Null: any active member.
 */
export type SubjectAttribute =
  | { key: string; kind: "number" }
  | { key: string; kind: "boolean" }
  | { key: string; kind: "choice"; options: readonly string[] };

export type SubjectInfo = {
  attributes: readonly SubjectAttribute[];
  sensitive: "payroll.view" | "loan.view" | "settlement.view" | null;
};

const LEAVE_CATEGORIES = [
  "annual",
  "sick",
  "maternity",
  "paternity",
  "marriage",
  "bereavement",
  "hajj",
  "exam",
  "iddah",
  "unpaid",
  "emergency",
  "compensatory",
] as const;

const EVENT: SubjectInfo = { attributes: [], sensitive: null };

export const WORKFLOW_SUBJECTS = {
  leave_request: {
    attributes: [
      { key: "days", kind: "number" },
      { key: "category", kind: "choice", options: LEAVE_CATEGORIES },
    ],
    sensitive: null,
  },
  leave_cancellation: { attributes: [], sensitive: null },
  attendance_correction: { attributes: [], sensitive: null },
  overtime: {
    attributes: [{ key: "kind", kind: "choice", options: ["workday", "rest_day", "holiday"] }],
    sensitive: null,
  },
  employee_confirmation: EVENT,
  employee_probation_extension: EVENT,
  employee_promotion: EVENT,
  employee_transfer: EVENT,
  employee_resignation: EVENT,
  employee_termination: EVENT,
  employee_profile_change: {
    attributes: [{ key: "section", kind: "choice", options: ["contact", "emergency_contacts", "dependants"] }],
    sensitive: null,
  },
  hr_request: { attributes: [], sensitive: null },
  loan_request: {
    attributes: [
      { key: "principal", kind: "number" },
      { key: "kind", kind: "choice", options: ["loan", "advance"] },
      { key: "overCap", kind: "boolean" },
    ],
    sensitive: "loan.view",
  },
  loan_schedule_change: {
    attributes: [{ key: "kind", kind: "choice", options: ["defer", "settle"] }],
    sensitive: "loan.view",
  },
  payroll_adjustment: {
    attributes: [
      { key: "amount", kind: "number" },
      { key: "kind", kind: "choice", options: ["earning", "deduction"] },
    ],
    sensitive: "payroll.view",
  },
  payroll_run: {
    attributes: [
      { key: "employees", kind: "number" },
      { key: "totalNet", kind: "number" },
      { key: "type", kind: "choice", options: ["regular", "off_cycle", "reversal"] },
    ],
    sensitive: "payroll.view",
  },
  final_settlement: { attributes: [{ key: "total", kind: "number" }], sensitive: "settlement.view" },
} as const satisfies Record<string, SubjectInfo>;

export type WorkflowSubjectType = keyof typeof WORKFLOW_SUBJECTS;
export const WORKFLOW_SUBJECT_TYPES = Object.keys(WORKFLOW_SUBJECTS) as WorkflowSubjectType[];

export function isWorkflowSubject(type: string): type is WorkflowSubjectType {
  return Object.hasOwn(WORKFLOW_SUBJECTS, type);
}

export function subjectInfo(type: string): SubjectInfo | null {
  return isWorkflowSubject(type) ? WORKFLOW_SUBJECTS[type] : null;
}

/** Does a delegation for these subject types (empty: all) cover this subject? */
export function delegationCovers(subjectTypes: readonly string[], subjectType: string): boolean {
  return subjectTypes.length === 0 || subjectTypes.includes(subjectType);
}

/**
 * Escalation timing (D70): reminded when the SLA passes (`dueAt`), moved up after another SLA
 * period. Null when the step has no SLA.
 */
export function escalatesAt(slaHours: number | undefined, dueAt: Date | null): Date | null {
  return slaHours && dueAt ? new Date(dueAt.getTime() + slaHours * 3_600_000) : null;
}
