import type { Step, SubjectAttributes } from "./definition";
import { evaluate } from "./definition";

/**
 * The approval state machine (MODULES O). Pure: it decides what should happen and returns it;
 * the DAL applies the result inside one transaction, with the instance row locked
 * (`SELECT … FOR UPDATE`), so two approvers acting at once are serialised and a task
 * completes only once.
 */

export type SubjectRef = {
  type: string;
  id: string;
  attrs: SubjectAttributes;
  /** The employee the request is about (for manager and department-head resolvers), if any. */
  employeeId: string | null;
};

/**
 * Finds approvers (membership IDs). Implemented by the DAL. Until employees and reporting
 * lines exist (Phase 8), `manager` and `departmentHead` return null and the fallback applies.
 */
export interface ApproverDirectory {
  manager(subject: SubjectRef, levels: number): Promise<string | null>;
  departmentHead(subject: SubjectRef): Promise<string | null>;
  /** Active members holding the role at a scope that contains the subject. */
  roleHolders(roleId: string, subject: SubjectRef): Promise<string[]>;
  isActiveMember(membershipId: string): Promise<boolean>;
  /** Active account owners: the last resort, so a request never waits on nobody. */
  accountOwners(): Promise<string[]>;
}

/** How many extra levels up a manager resolver climbs to avoid self-approval. */
const MAX_EXTRA_LEVELS = 5;

export type Resolution = { assignees: string[]; usedFallback: boolean };

/**
 * Resolves a step's approvers, never including the requester (self-approval is impossible,
 * MODULES O): a manager resolver climbs a level; otherwise the step's fallback role, then the
 * account owners. An empty result means nobody can approve.
 */
export async function resolveStep(
  step: Step,
  subject: SubjectRef,
  requester: string,
  dir: ApproverDirectory,
): Promise<Resolution> {
  const notRequester = (ids: Iterable<string>) => [...new Set(ids)].filter((id) => id !== requester).sort();

  let primary: string[] = [];
  const r = step.resolver;
  switch (r.kind) {
    case "manager": {
      for (let level = r.levels; level <= r.levels + MAX_EXTRA_LEVELS; level++) {
        const m = await dir.manager(subject, level);
        if (m === null) break;
        if (m !== requester) {
          primary = [m];
          break;
        }
      }
      break;
    }
    case "department_head": {
      const h = await dir.departmentHead(subject);
      primary = h ? notRequester([h]) : [];
      break;
    }
    case "role":
      primary = notRequester(await dir.roleHolders(r.roleId, subject));
      break;
    case "member":
      primary = (await dir.isActiveMember(r.membershipId)) ? notRequester([r.membershipId]) : [];
      break;
  }
  if (primary.length > 0) return { assignees: primary, usedFallback: false };

  if (step.fallbackRoleId) {
    const fallback = notRequester(await dir.roleHolders(step.fallbackRoleId, subject));
    if (fallback.length > 0) return { assignees: fallback, usedFallback: true };
  }
  return { assignees: notRequester(await dir.accountOwners()), usedFallback: true };
}

export type Plan =
  | { kind: "assign"; stepIndex: number; assignees: string[]; usedFallback: boolean; skipped: number[] }
  | { kind: "approved"; skipped: number[] }
  | { kind: "no_approver"; stepIndex: number; skipped: number[] };

/** Plans from `fromStep`: skips steps whose condition holds, then resolves the first remaining one. */
export async function planFrom(
  steps: readonly Step[],
  fromStep: number,
  subject: SubjectRef,
  requester: string,
  dir: ApproverDirectory,
): Promise<Plan> {
  const skipped: number[] = [];
  for (let i = fromStep; i < steps.length; i++) {
    const step = steps[i] as Step;
    if (step.skipIf && evaluate(step.skipIf, subject.attrs)) {
      skipped.push(i);
      continue;
    }
    const { assignees, usedFallback } = await resolveStep(step, subject, requester, dir);
    if (assignees.length === 0) return { kind: "no_approver", stepIndex: i, skipped };
    return { kind: "assign", stepIndex: i, assignees, usedFallback, skipped };
  }
  return { kind: "approved", skipped };
}

export type InstanceStatus = "pending" | "approved" | "rejected" | "cancelled" | "changes_requested";
export type TaskStatus = "open" | "completed" | "skipped" | "cancelled" | "expired";
export type Decision = "approved" | "rejected" | "changes_requested";

export type TaskState = { id: string; stepIndex: number; assignee: string; status: TaskStatus };
export type InstanceState = {
  status: InstanceStatus;
  currentStep: number;
  requester: string;
  steps: readonly Step[];
  tasks: readonly TaskState[];
};

export type DecisionResult =
  | { ok: false; error: "NOT_FOUND" | "CONFLICT" }
  | {
      ok: true;
      completeTask: string;
      outcome: Decision;
      /** Other open tasks to close as cancelled. */
      cancelTasks: string[];
      next: { kind: "wait" } | { kind: "advance"; fromStep: number } | { kind: "finish"; status: InstanceStatus };
    };

/**
 * An approver decides on their task. Only the assignee may decide (delegation arrives in
 * Phase 14), only on an open task of the current step of a pending instance.
 */
export function decide(state: InstanceState, taskId: string, actor: string, decision: Decision): DecisionResult {
  const task = state.tasks.find((t) => t.id === taskId);
  // Someone else's task looks like a missing one (PERMISSIONS §2: denied by scope looks like not found).
  if (!task || task.assignee !== actor) return { ok: false, error: "NOT_FOUND" };
  if (state.status !== "pending" || task.status !== "open" || task.stepIndex !== state.currentStep) {
    return { ok: false, error: "CONFLICT" };
  }

  const otherOpen = state.tasks.filter((t) => t.status === "open" && t.id !== taskId);
  if (decision !== "approved") {
    return {
      ok: true,
      completeTask: taskId,
      outcome: decision,
      cancelTasks: otherOpen.map((t) => t.id),
      next: { kind: "finish", status: decision },
    };
  }

  const step = state.steps[state.currentStep];
  if (!step) return { ok: false, error: "CONFLICT" };
  const sameStepOpen = otherOpen.filter((t) => t.stepIndex === state.currentStep);
  if (step.mode === "parallel_all" && sameStepOpen.length > 0) {
    return { ok: true, completeTask: taskId, outcome: "approved", cancelTasks: [], next: { kind: "wait" } };
  }
  return {
    ok: true,
    completeTask: taskId,
    outcome: "approved",
    cancelTasks: sameStepOpen.map((t) => t.id),
    next: { kind: "advance", fromStep: state.currentStep + 1 },
  };
}

export type RequesterResult = { ok: false; error: "NOT_FOUND" | "CONFLICT" } | { ok: true; cancelTasks: string[] };

/** The requester cancels while the request is still pending (MODULES O). */
export function cancel(state: InstanceState, actor: string): RequesterResult {
  if (actor !== state.requester) return { ok: false, error: "NOT_FOUND" };
  if (state.status !== "pending") return { ok: false, error: "CONFLICT" };
  return { ok: true, cancelTasks: state.tasks.filter((t) => t.status === "open").map((t) => t.id) };
}

/** The requester resubmits after changes were requested; the flow restarts at the first step. */
export function resubmit(state: InstanceState, actor: string): RequesterResult {
  if (actor !== state.requester) return { ok: false, error: "NOT_FOUND" };
  if (state.status !== "changes_requested") return { ok: false, error: "CONFLICT" };
  return { ok: true, cancelTasks: [] };
}

export type ReassignResult =
  | { ok: false; error: "NOT_FOUND" | "CONFLICT" | "SELF_APPROVAL" | "SAME_ASSIGNEE" }
  | { ok: true; cancelTask: string; stepIndex: number; from: string };

/**
 * An admin with `workflow.admin` moves an open task to someone else (MODULES O). The new
 * assignee can't be the requester. The admin doesn't approve on anyone's behalf (PERMISSIONS §5).
 */
export function reassign(state: InstanceState, taskId: string, to: string): ReassignResult {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return { ok: false, error: "NOT_FOUND" };
  if (state.status !== "pending" || task.status !== "open") return { ok: false, error: "CONFLICT" };
  if (to === state.requester) return { ok: false, error: "SELF_APPROVAL" };
  if (to === task.assignee) return { ok: false, error: "SAME_ASSIGNEE" };
  if (state.tasks.some((t) => t.status === "open" && t.stepIndex === task.stepIndex && t.assignee === to)) {
    return { ok: false, error: "SAME_ASSIGNEE" };
  }
  return { ok: true, cancelTask: task.id, stepIndex: task.stepIndex, from: task.assignee };
}

/** Due date of a new task from the step's SLA. */
export function dueAt(step: Step, now: Date): Date | null {
  return step.slaHours ? new Date(now.getTime() + step.slaHours * 3_600_000) : null;
}
