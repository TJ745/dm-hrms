// TESTING.md §6 (workflow engine with persistence) and §7 (two approvers acting on one task).
import { withTenant } from "@dmhr/database";
import { afterAll, describe, expect, it } from "vitest";
import {
  countMyOpenTasks,
  decideTask,
  getInstance,
  listMyOpenTasks,
  reassignTask,
  resubmitInstance,
  cancelInstance,
} from "@/server/dal/workflow";
import { listNotifications, unreadCount } from "@/server/dal/notifications";
import {
  type TestTenant,
  addMember,
  closeClients,
  contextFor,
  createTenant,
  db,
  expectCode,
  openTasks,
  ownerContext,
  outboxFor,
  publishDefinition,
  submit,
} from "./fixtures";

afterAll(closeClients);

async function setup() {
  const t = await createTenant();
  const owner = await ownerContext(t);
  const requester = await addMember(t, ["employee"], { name: "Requester" });
  const hr1 = await addMember(t, ["hr_admin"], { name: "HR One" });
  const hr2 = await addMember(t, ["hr_admin"], { name: "HR Two" });
  const fin = await addMember(t, ["finance_approver"], { name: "Finance" });
  return {
    t,
    owner,
    requester: await contextFor(requester.userId, t.slug),
    hr1: await contextFor(hr1.userId, t.slug),
    hr2: await contextFor(hr2.userId, t.slug),
    fin: await contextFor(fin.userId, t.slug),
  };
}

const actionsOf = (t: TestTenant, instanceId: string) =>
  withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
    tx.workflowAction.findMany({ where: { tenantId: t.tenantId, instanceId }, orderBy: { at: "asc" } }),
  );

describe("conditional two-step approval (MODULES O, AC1)", () => {
  it("> 5 days: HR, then finance; ≤ 5 days: HR only", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [
      { resolver: { kind: "role", roleId: s.t.roles.hr_admin }, mode: "parallel_any" },
      { resolver: { kind: "role", roleId: s.t.roles.finance_approver }, skipIf: { attr: "days", op: "lte", value: 5 } },
    ]);

    const long = await submit(s.requester, { days: 7 });
    expect(long.status).toBe("pending");
    const longHrTask = (await openTasks(s.owner, long.instanceId)).find(
      (x) => x.assigneeMembershipId === s.hr1.membershipId,
    );
    await decideTask(db(), s.hr1, { taskId: longHrTask!.id, decision: "approved" });
    const finTasks = await openTasks(s.owner, long.instanceId);
    expect(finTasks.map((x) => x.assigneeMembershipId)).toEqual([s.fin.membershipId]);
    const done = await decideTask(db(), s.fin, { taskId: finTasks[0]!.id, decision: "approved" });
    expect(done.status).toBe("approved");

    const short = await submit(s.requester, { days: 3 });
    const hrTask = (await openTasks(s.owner, short.instanceId)).find(
      (x) => x.assigneeMembershipId === s.hr2.membershipId,
    );
    expect((await decideTask(db(), s.hr2, { taskId: hrTask!.id, decision: "approved" })).status).toBe("approved");
    expect((await actionsOf(s.t, short.instanceId)).map((a) => a.action)).toEqual(["submit", "approve", "skip"]);
  });
});

describe("parallel steps", () => {
  it("parallel-any: the first approval completes the step and closes the other task (AC2)", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [
      { resolver: { kind: "role", roleId: s.t.roles.hr_admin }, mode: "parallel_any" },
    ]);
    const { instanceId } = await submit(s.requester);
    const tasks = await openTasks(s.owner, instanceId);
    expect(tasks.length).toBeGreaterThanOrEqual(2);
    const mine = tasks.find((x) => x.assigneeMembershipId === s.hr1.membershipId)!;
    expect((await decideTask(db(), s.hr1, { taskId: mine.id, decision: "approved" })).status).toBe("approved");
    expect(await openTasks(s.owner, instanceId)).toEqual([]);
    const other = tasks.find((x) => x.assigneeMembershipId === s.hr2.membershipId)!;
    await expectCode(decideTask(db(), s.hr2, { taskId: other.id, decision: "approved" }), "CONFLICT");
  });

  it("parallel-all: needs every approver", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [
      { resolver: { kind: "role", roleId: s.t.roles.hr_admin }, mode: "parallel_all" },
    ]);
    const { instanceId } = await submit(s.requester);
    const tasks = await openTasks(s.owner, instanceId);
    const statuses = [];
    for (const task of tasks) {
      const ctx = [s.hr1, s.hr2, s.owner].find((c) => c.membershipId === task.assigneeMembershipId)!;
      statuses.push((await decideTask(db(), ctx, { taskId: task.id, decision: "approved" })).status);
    }
    expect(statuses.at(-1)).toBe("approved");
    expect(statuses.slice(0, -1).every((st) => st === "pending")).toBe(true);
  });

  it("two approvers deciding at the same moment: exactly one decision is recorded (TESTING §7)", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [
      { resolver: { kind: "role", roleId: s.t.roles.hr_admin }, mode: "parallel_any" },
    ]);
    const { instanceId } = await submit(s.requester);
    const tasks = await openTasks(s.owner, instanceId);
    const t1 = tasks.find((x) => x.assigneeMembershipId === s.hr1.membershipId)!;
    const t2 = tasks.find((x) => x.assigneeMembershipId === s.hr2.membershipId)!;
    const results = await Promise.allSettled([
      decideTask(db(), s.hr1, { taskId: t1.id, decision: "approved" }),
      decideTask(db(), s.hr2, { taskId: t2.id, decision: "rejected", comment: "No" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const decisions = (await actionsOf(s.t, instanceId)).filter((a) => a.action === "approve" || a.action === "reject");
    expect(decisions).toHaveLength(1);
  });

  it("the same approval sent twice (a retry) succeeds once and records one action", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [{ resolver: { kind: "member", membershipId: s.hr1.membershipId } }]);
    const { instanceId } = await submit(s.requester);
    const [task] = await openTasks(s.owner, instanceId);
    await decideTask(db(), s.hr1, { taskId: task!.id, decision: "approved" });
    await decideTask(db(), s.hr1, { taskId: task!.id, decision: "approved" });
    expect((await actionsOf(s.t, instanceId)).filter((a) => a.action === "approve")).toHaveLength(1);
  });
});

describe("self-approval and fallback", () => {
  it("a requester who holds the approving role is never asked to approve their own request (AC4)", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [{ resolver: { kind: "role", roleId: s.t.roles.hr_admin }, mode: "single" }]);
    const { instanceId } = await submit(s.hr1);
    const assignees = (await openTasks(s.owner, instanceId)).map((x) => x.assigneeMembershipId);
    expect(assignees).not.toContain(s.hr1.membershipId);
    expect(assignees).toContain(s.hr2.membershipId);
  });

  it("falls back to the step's fallback role when the resolver finds nobody (no manager yet)", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [
      { resolver: { kind: "manager", levels: 1 }, fallbackRoleId: s.t.roles.finance_approver },
    ]);
    const { instanceId } = await submit(s.requester);
    expect((await openTasks(s.owner, instanceId)).map((x) => x.assigneeMembershipId)).toEqual([s.fin.membershipId]);
  });

  it("an owner alone in a tenant can't submit: nobody else could approve", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    await publishDefinition(owner, [{ resolver: { kind: "manager", levels: 1 } }]);
    await expectCode(submit(owner), "BUSINESS_RULE", "errors.workflow.noApprover");
  });

  it("without a definition nothing can be submitted", async () => {
    const s = await setup();
    await expectCode(submit(s.requester), "BUSINESS_RULE", "errors.workflow.noDefinition");
  });
});

describe("requester actions, reassignment and history", () => {
  it("reject, request changes then resubmit, cancel", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [{ resolver: { kind: "member", membershipId: s.hr1.membershipId } }]);

    const a = await submit(s.requester);
    const [ta] = await openTasks(s.owner, a.instanceId);
    expect(
      (await decideTask(db(), s.hr1, { taskId: ta!.id, decision: "rejected", comment: "Missing dates" })).status,
    ).toBe("rejected");

    const b = await submit(s.requester);
    const [tb] = await openTasks(s.owner, b.instanceId);
    await decideTask(db(), s.hr1, { taskId: tb!.id, decision: "changes_requested", comment: "Attach the form" });
    await expectCode(resubmitInstance(db(), s.hr1, { instanceId: b.instanceId }), "NOT_FOUND");
    await resubmitInstance(db(), s.requester, { instanceId: b.instanceId });
    expect(await openTasks(s.owner, b.instanceId)).toHaveLength(1);

    await cancelInstance(db(), s.requester, { instanceId: b.instanceId });
    expect(await openTasks(s.owner, b.instanceId)).toEqual([]);
    await expectCode(cancelInstance(db(), s.requester, { instanceId: b.instanceId }), "CONFLICT");

    const history = await getInstance(db(), s.requester, b.instanceId);
    expect(history.status).toBe("cancelled");
    expect(history.timeline.map((e) => e.action)).toEqual(["submit", "request_changes", "resubmit", "cancel"]);
  });

  it("an admin reassigns with a reason; never to the requester", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [{ resolver: { kind: "member", membershipId: s.fin.membershipId } }]);
    const { instanceId } = await submit(s.requester);
    const [task] = await openTasks(s.owner, instanceId);
    await expectCode(
      reassignTask(db(), s.fin, { taskId: task!.id, toMembershipId: s.hr2.membershipId, comment: "x" }),
      "FORBIDDEN",
    );
    await expectCode(
      reassignTask(db(), s.hr1, { taskId: task!.id, toMembershipId: s.requester.membershipId, comment: "x" }),
      "BUSINESS_RULE",
      "errors.workflow.selfApproval",
    );
    await reassignTask(db(), s.hr1, { taskId: task!.id, toMembershipId: s.hr2.membershipId, comment: "On leave" });
    const [moved] = await openTasks(s.owner, instanceId);
    expect(moved).toMatchObject({
      assigneeMembershipId: s.hr2.membershipId,
      delegatedFromMembershipId: s.fin.membershipId,
    });
    expect(await countMyOpenTasks(db(), s.fin)).toBe(0);
    expect((await listMyOpenTasks(db(), s.hr2)).map((x) => x.instanceId)).toContain(instanceId);
  });

  it("history is visible to the people involved and not found for others", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [{ resolver: { kind: "member", membershipId: s.fin.membershipId } }]);
    const { instanceId } = await submit(s.requester);
    const other = await contextFor((await addMember(s.t, ["employee"])).userId, s.t.slug);
    await expect(getInstance(db(), s.fin, instanceId)).resolves.toMatchObject({ status: "pending" });
    await expectCode(getInstance(db(), other, instanceId), "NOT_FOUND");
  });

  it("a definition change applies to new requests only", async () => {
    const s = await setup();
    const { definitionId } = await publishDefinition(s.owner, [
      { resolver: { kind: "member", membershipId: s.hr1.membershipId } },
    ]);
    const running = await submit(s.requester);
    const { saveWorkflowDefinition } = await import("@/server/dal/workflow");
    await saveWorkflowDefinition(db(), s.owner, {
      definitionId,
      subjectType: "test_subject",
      nameAr: "موافقة",
      nameEn: "Approval v2",
      steps: [
        { resolver: { kind: "member", membershipId: s.hr1.membershipId } },
        { resolver: { kind: "member", membershipId: s.fin.membershipId } },
      ],
    });
    const [task] = await openTasks(s.owner, running.instanceId);
    expect((await decideTask(db(), s.hr1, { taskId: task!.id, decision: "approved" })).status).toBe("approved");
    const fresh = await submit(s.requester);
    const [t2] = await openTasks(s.owner, fresh.instanceId);
    expect((await decideTask(db(), s.hr1, { taskId: t2!.id, decision: "approved" })).status).toBe("pending");
  });
});

describe("notifications (MODULES P, in-app)", () => {
  it("approvers are told about new tasks and requesters about decisions, through the outbox", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [{ resolver: { kind: "member", membershipId: s.hr1.membershipId } }]);
    const { instanceId } = await submit(s.requester);
    expect(await unreadCount(db(), s.hr1)).toBe(1);
    const [task] = await openTasks(s.owner, instanceId);
    await decideTask(db(), s.hr1, { taskId: task!.id, decision: "approved" });
    const { items } = await listNotifications(db(), s.requester, { page: 1 });
    expect(items[0]).toMatchObject({ eventCode: "workflow.requestApproved", linkPath: `/approvals/${instanceId}` });
    const pushed = await outboxFor(s.t.tenantId, "notification.created");
    expect(pushed.length).toBeGreaterThanOrEqual(2);
    // Payloads carry IDs only (ARCHITECTURE §13).
    expect(Object.keys(pushed[0]!.payload as object).sort()).toEqual(["membershipId", "notificationId", "userId"]);
  });
});
