import { describe, expect, it } from "vitest";
import { WORKFLOW_SUBJECT_TYPES, delegationCovers, escalatesAt, isWorkflowSubject, subjectInfo } from "../src";

describe("subject catalogue (Phase 14)", () => {
  it("lists every subject in MODULES O v1", () => {
    expect(WORKFLOW_SUBJECT_TYPES).toHaveLength(17);
    expect(isWorkflowSubject("leave_request")).toBe(true);
    expect(isWorkflowSubject("nope")).toBe(false);
  });

  it("marks payroll, loans and settlements sensitive (D69)", () => {
    expect(subjectInfo("payroll_run")?.sensitive).toBe("payroll.view");
    expect(subjectInfo("payroll_adjustment")?.sensitive).toBe("payroll.view");
    expect(subjectInfo("loan_request")?.sensitive).toBe("loan.view");
    expect(subjectInfo("loan_schedule_change")?.sensitive).toBe("loan.view");
    expect(subjectInfo("final_settlement")?.sensitive).toBe("settlement.view");
    expect(subjectInfo("leave_request")?.sensitive).toBeNull();
  });

  it("a delegation without types covers every type", () => {
    expect(delegationCovers([], "overtime")).toBe(true);
    expect(delegationCovers(["leave_request"], "overtime")).toBe(false);
  });

  it("escalation comes one SLA period after the due time (D70)", () => {
    const due = new Date("2026-12-14T08:00:00Z");
    expect(escalatesAt(24, due)?.toISOString()).toBe("2026-12-15T08:00:00.000Z");
    expect(escalatesAt(undefined, due)).toBeNull();
    expect(escalatesAt(24, null)).toBeNull();
  });
});
