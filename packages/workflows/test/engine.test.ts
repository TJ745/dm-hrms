import { describe, expect, it } from "vitest";
import {
  type ApproverDirectory,
  type InstanceState,
  type Step,
  type SubjectRef,
  cancel,
  decide,
  dueAt,
  evaluate,
  planFrom,
  reassign,
  resolveStep,
  resubmit,
  selectDefinition,
  stepsSchema,
} from "../src";

const ROLE_HR = "0193b3c4-0000-7000-8000-0000000000a1";
const ROLE_FIN = "0193b3c4-0000-7000-8000-0000000000a2";

/** An org: employee e1 → manager m1 → m2 → m3. Membership IDs double as names. */
function directory(overrides: Partial<ApproverDirectory> = {}): ApproverDirectory {
  const chain = ["m1", "m2", "m3"];
  return {
    manager: async (_s, levels) => chain[levels - 1] ?? null,
    departmentHead: async () => "head",
    roleHolders: async (roleId) => (roleId === ROLE_HR ? ["hr1", "hr2"] : roleId === ROLE_FIN ? ["fin"] : []),
    isActiveMember: async (id) => id !== "gone",
    accountOwners: async () => ["owner"],
    ...overrides,
  };
}

const subject = (attrs: SubjectRef["attrs"] = {}): SubjectRef => ({
  type: "leave_request",
  id: "s1",
  attrs,
  employeeId: "e1",
});

const step = (s: Partial<Step> & Pick<Step, "resolver">): Step => ({ mode: "single", ...s });

describe("conditions", () => {
  const attrs = { days: 7, department: "ops", paid: true };

  it("compares numbers, equality and lists", () => {
    expect(evaluate({ attr: "days", op: "gt", value: 5 }, attrs)).toBe(true);
    expect(evaluate({ attr: "days", op: "lte", value: 5 }, attrs)).toBe(false);
    expect(evaluate({ attr: "department", op: "in", value: ["ops", "hr"] }, attrs)).toBe(true);
    expect(evaluate({ attr: "paid", op: "eq", value: true }, attrs)).toBe(true);
  });

  it("combines with all, any and not", () => {
    expect(
      evaluate(
        {
          all: [{ attr: "days", op: "gte", value: 7 }, { not: { attr: "department", op: "eq", value: "hr" } }],
        },
        attrs,
      ),
    ).toBe(true);
    expect(
      evaluate(
        {
          any: [
            { attr: "days", op: "lt", value: 2 },
            { attr: "paid", op: "eq", value: false },
          ],
        },
        attrs,
      ),
    ).toBe(false);
  });

  it("is false for missing attributes and type mismatches", () => {
    expect(evaluate({ attr: "amount", op: "gt", value: 1 }, attrs)).toBe(false);
    expect(evaluate({ attr: "department", op: "gt", value: 1 }, attrs)).toBe(false);
  });
});

describe("definition selection", () => {
  const defs = [
    { id: "b", priority: 0, condition: null },
    { id: "a", priority: 10, condition: { attr: "days", op: "gt" as const, value: 5 } },
  ];

  it("prefers the higher-priority matching definition", () => {
    expect(selectDefinition(defs, { days: 7 })?.id).toBe("a");
    expect(selectDefinition(defs, { days: 3 })?.id).toBe("b");
  });

  it("returns null when nothing matches", () => {
    expect(selectDefinition([defs[1]!], { days: 1 })).toBeNull();
  });
});

describe("step schema", () => {
  it("defaults mode and manager levels", () => {
    const [s] = stepsSchema.parse([{ resolver: { kind: "manager" } }]);
    expect(s).toEqual({ resolver: { kind: "manager", levels: 1 }, mode: "single" });
  });

  it("rejects an empty definition and unknown resolvers", () => {
    expect(stepsSchema.safeParse([]).success).toBe(false);
    expect(stepsSchema.safeParse([{ resolver: { kind: "ceo" } }]).success).toBe(false);
  });
});

describe("approver resolution", () => {
  it("resolves the direct manager", async () => {
    const r = await resolveStep(
      step({ resolver: { kind: "manager", levels: 1 } }),
      subject(),
      "e1-member",
      directory(),
    );
    expect(r).toEqual({ assignees: ["m1"], usedFallback: false });
  });

  it("never asks the requester to approve their own request: climbs one level (MODULES O, AC4)", async () => {
    const r = await resolveStep(step({ resolver: { kind: "manager", levels: 1 } }), subject(), "m1", directory());
    expect(r.assignees).toEqual(["m2"]);
  });

  it("removes the requester from role holders", async () => {
    const r = await resolveStep(step({ resolver: { kind: "role", roleId: ROLE_HR } }), subject(), "hr1", directory());
    expect(r.assignees).toEqual(["hr2"]);
  });

  it("uses the fallback role when nobody resolves (empty manager position)", async () => {
    const dir = directory({ manager: async () => null });
    const r = await resolveStep(
      step({ resolver: { kind: "manager", levels: 1 }, fallbackRoleId: ROLE_HR }),
      subject(),
      "x",
      dir,
    );
    expect(r).toEqual({ assignees: ["hr1", "hr2"], usedFallback: true });
  });

  it("falls back to the account owners as a last resort, never the requester", async () => {
    const dir = directory({ manager: async () => null });
    expect(
      (await resolveStep(step({ resolver: { kind: "manager", levels: 1 } }), subject(), "x", dir)).assignees,
    ).toEqual(["owner"]);
    expect(
      (await resolveStep(step({ resolver: { kind: "manager", levels: 1 } }), subject(), "owner", dir)).assignees,
    ).toEqual([]);
  });

  it("ignores an inactive named member", async () => {
    const r = await resolveStep(
      step({ resolver: { kind: "member", membershipId: "gone" } }),
      subject(),
      "x",
      directory(),
    );
    expect(r).toEqual({ assignees: ["owner"], usedFallback: true });
  });
});

describe("planning (MODULES O, AC1: two steps over 5 days, one step otherwise)", () => {
  const steps: Step[] = [
    step({ resolver: { kind: "manager", levels: 1 } }),
    step({ resolver: { kind: "role", roleId: ROLE_HR }, skipIf: { attr: "days", op: "lte", value: 5 } }),
  ];

  it("> 5 days: manager, then HR", async () => {
    const first = await planFrom(steps, 0, subject({ days: 7 }), "req", directory());
    expect(first).toMatchObject({ kind: "assign", stepIndex: 0, assignees: ["m1"] });
    const second = await planFrom(steps, 1, subject({ days: 7 }), "req", directory());
    expect(second).toMatchObject({ kind: "assign", stepIndex: 1, assignees: ["hr1", "hr2"] });
  });

  it("≤ 5 days: the HR step is skipped and the request is approved after the manager", async () => {
    const after = await planFrom(steps, 1, subject({ days: 3 }), "req", directory());
    expect(after).toEqual({ kind: "approved", skipped: [1] });
  });

  it("reports when nobody at all can approve", async () => {
    const dir = directory({ manager: async () => null, accountOwners: async () => ["req"] });
    expect(await planFrom(steps, 0, subject({ days: 7 }), "req", dir)).toEqual({
      kind: "no_approver",
      stepIndex: 0,
      skipped: [],
    });
  });
});

describe("decisions", () => {
  const base = (mode: Step["mode"], tasks: InstanceState["tasks"]): InstanceState => ({
    status: "pending",
    currentStep: 0,
    requester: "req",
    steps: [
      step({ resolver: { kind: "role", roleId: ROLE_HR }, mode }),
      step({ resolver: { kind: "manager", levels: 1 } }),
    ],
    tasks,
  });
  const open = (id: string, assignee: string, stepIndex = 0) => ({ id, assignee, stepIndex, status: "open" as const });

  it("parallel-any: the first approval completes the step and closes the other task (AC2)", () => {
    const r = decide(base("parallel_any", [open("t1", "hr1"), open("t2", "hr2")]), "t1", "hr1", "approved");
    expect(r).toEqual({
      ok: true,
      completeTask: "t1",
      outcome: "approved",
      cancelTasks: ["t2"],
      next: { kind: "advance", fromStep: 1 },
    });
  });

  it("parallel-all: waits for every approver", () => {
    const state = base("parallel_all", [open("t1", "hr1"), open("t2", "hr2")]);
    expect(decide(state, "t1", "hr1", "approved")).toMatchObject({ ok: true, next: { kind: "wait" } });
    const last = { ...state, tasks: [{ ...open("t1", "hr1"), status: "completed" as const }, open("t2", "hr2")] };
    expect(decide(last, "t2", "hr2", "approved")).toMatchObject({ ok: true, next: { kind: "advance", fromStep: 1 } });
  });

  it("a rejection ends the instance and closes every open task", () => {
    const r = decide(base("parallel_all", [open("t1", "hr1"), open("t2", "hr2")]), "t2", "hr2", "rejected");
    expect(r).toMatchObject({ ok: true, cancelTasks: ["t1"], next: { kind: "finish", status: "rejected" } });
  });

  it("request changes ends the round", () => {
    const r = decide(base("single", [open("t1", "hr1")]), "t1", "hr1", "changes_requested");
    expect(r).toMatchObject({ ok: true, next: { kind: "finish", status: "changes_requested" } });
  });

  it("someone else's task looks not found; a closed task is a conflict (completes only once)", () => {
    const state = base("single", [open("t1", "hr1")]);
    expect(decide(state, "t1", "hr2", "approved")).toEqual({ ok: false, error: "NOT_FOUND" });
    const done = { ...state, tasks: [{ ...open("t1", "hr1"), status: "completed" as const }] };
    expect(decide(done, "t1", "hr1", "approved")).toEqual({ ok: false, error: "CONFLICT" });
    expect(decide({ ...state, status: "cancelled" }, "t1", "hr1", "approved")).toEqual({
      ok: false,
      error: "CONFLICT",
    });
  });
});

describe("requester and admin actions", () => {
  const state: InstanceState = {
    status: "pending",
    currentStep: 0,
    requester: "req",
    steps: [step({ resolver: { kind: "role", roleId: ROLE_HR } })],
    tasks: [{ id: "t1", assignee: "hr1", stepIndex: 0, status: "open" }],
  };

  it("only the requester cancels, and only while pending", () => {
    expect(cancel(state, "req")).toEqual({ ok: true, cancelTasks: ["t1"] });
    expect(cancel(state, "hr1")).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(cancel({ ...state, status: "approved" }, "req")).toEqual({ ok: false, error: "CONFLICT" });
  });

  it("resubmission is allowed only after changes were requested", () => {
    expect(resubmit(state, "req")).toEqual({ ok: false, error: "CONFLICT" });
    expect(resubmit({ ...state, status: "changes_requested" }, "req")).toEqual({ ok: true, cancelTasks: [] });
  });

  it("reassignment never goes to the requester or to the current assignee", () => {
    expect(reassign(state, "t1", "hr2")).toEqual({ ok: true, cancelTask: "t1", stepIndex: 0, from: "hr1" });
    expect(reassign(state, "t1", "req")).toEqual({ ok: false, error: "SELF_APPROVAL" });
    expect(reassign(state, "t1", "hr1")).toEqual({ ok: false, error: "SAME_ASSIGNEE" });
  });

  it("sets the due date from the SLA", () => {
    const now = new Date("2026-12-08T09:00:00Z");
    expect(dueAt(step({ resolver: { kind: "manager", levels: 1 }, slaHours: 24 }), now)?.toISOString()).toBe(
      "2026-12-09T09:00:00.000Z",
    );
    expect(dueAt(step({ resolver: { kind: "manager", levels: 1 } }), now)).toBeNull();
  });
});
