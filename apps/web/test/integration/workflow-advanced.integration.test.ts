// Phase 14: advanced approvals and notifications (MODULES O, P; D69–D72) against the real
// database. Delegation (AC3: the history shows the delegate and the approver), the sensitive
// guard, reminders and escalation run by the worker's SLA job, the designer's guards,
// notification preferences, and email/push delivery that never sends twice (MODULES P AC).
import { addDays } from "@dmhr/business-logic";
import { uuidv7, withTenant } from "@dmhr/database";
import type { EmailMessage, PushMessage, PushReceipt, PushSender, PushTicket } from "@dmhr/notifications";
import { type CompanyInput, delegationInput } from "@dmhr/validation";
import { notifyMember } from "@dmhr/workflows/db";
import { afterAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import { createDelegation, myDelegations, revokeDelegation } from "@/server/dal/delegations";
import { myPreferences, setMyPreference } from "@/server/dal/notification-preferences";
import { saveCompany } from "@/server/dal/organization/companies";
import { decideTask, listMyOpenTasks } from "@/server/dal/workflow";
import { listDefinitions, saveDesignedDefinition, setDefinitionActive } from "@/server/dal/workflow-designer";
import { checkPushReceipts, deliverNotification } from "../../../worker/src/notifications/deliver";
import { runWorkflowSla } from "../../../worker/src/workflow/sla";
import {
  APP_URL,
  type TestTenant,
  addMember,
  closeClients,
  contextFor,
  createTenant,
  db,
  expectCode,
  openTasks,
  ownerContext,
  platformClient,
  publishDefinition,
  submit,
  uniq,
} from "./fixtures";

afterAll(closeClients);

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
const HOUR = 3_600_000;

type Member = { ctx: TenantContext; membershipId: string; userId: string };

async function setup() {
  const t = await createTenant();
  const owner = await ownerContext(t);
  const member = async (roles: Parameters<typeof addMember>[1], name: string): Promise<Member> => {
    const m = await addMember(t, roles, { name });
    return { ctx: await contextFor(m.userId, t.slug), membershipId: m.membershipId, userId: m.userId };
  };
  return {
    t,
    owner,
    requester: await member(["employee"], "Requester"),
    approver: await member(["hr_admin"], "Approver"),
    delegate: await member(["hr_admin"], "Delegate"),
    plain: await member(["employee"], "Plain"),
    fin: await member(["finance_approver"], "Finance"),
  };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const actionsOf = (t: TestTenant, instanceId: string) =>
  withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
    tx.workflowAction.findMany({ where: { tenantId: t.tenantId, instanceId }, orderBy: { at: "asc" } }),
  );

const notificationsOf = (t: TestTenant, membershipId: string, eventCode: string) =>
  platformClient().notification.findMany({
    where: { tenantId: t.tenantId, recipientMembershipId: membershipId, eventCode },
  });

const delegate = (ctx: TenantContext, input: Record<string, unknown>) =>
  createDelegation(db(), ctx, delegationInput.parse({ subjectTypes: [], ...input }));

describe("delegation (MODULES O AC3, D69)", () => {
  it("moves open tasks, routes new ones, and records both people in the history", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [{ resolver: { kind: "member", membershipId: s.approver.membershipId } }]);
    const first = await submit(s.requester.ctx);

    const { delegationId, moved } = await delegate(s.approver.ctx, {
      toMembershipId: s.delegate.membershipId,
      startDate: today(),
      endDate: addDays(today(), 7),
      reason: "Annual leave",
    });
    expect(moved).toBe(1);
    const [movedTask] = await openTasks(s.owner, first.instanceId);
    expect(movedTask).toMatchObject({
      assigneeMembershipId: s.delegate.membershipId,
      delegatedFromMembershipId: s.approver.membershipId,
    });
    expect(await notificationsOf(s.t, s.delegate.membershipId, "workflow.delegationReceived")).toHaveLength(1);

    // A request made during the period goes straight to the delegate.
    const second = await submit(s.requester.ctx);
    const inbox = await listMyOpenTasks(db(), s.delegate.ctx);
    expect(inbox.find((x) => x.instanceId === second.instanceId)?.onBehalfOfName).toBe("Approver");
    expect(await listMyOpenTasks(db(), s.approver.ctx)).toHaveLength(0);

    await decideTask(db(), s.delegate.ctx, { taskId: movedTask!.id, decision: "approved" });
    const history = await actionsOf(s.t, first.instanceId);
    expect(history.map((a) => a.action)).toEqual(["submit", "delegate", "approve"]);
    expect(history[1]).toMatchObject({ actorMembershipId: null, onBehalfOfMembershipId: s.approver.membershipId });
    expect(history[2]).toMatchObject({
      actorMembershipId: s.delegate.membershipId,
      onBehalfOfMembershipId: s.approver.membershipId,
    });

    // Both sides see it; after revoking, new requests go back to the approver.
    expect((await myDelegations(db(), s.approver.ctx)).given.map((d) => d.id)).toEqual([delegationId]);
    expect((await myDelegations(db(), s.delegate.ctx)).received.map((d) => d.id)).toEqual([delegationId]);
    await revokeDelegation(db(), s.approver.ctx, delegationId);
    const third = await submit(s.requester.ctx);
    expect((await openTasks(s.owner, third.instanceId)).map((x) => x.assigneeMembershipId)).toEqual([
      s.approver.membershipId,
    ]);
  });

  it("refuses self, past and sensitive delegations; only a workflow admin sets one for someone else", async () => {
    const s = await setup();
    const range = { startDate: today(), endDate: addDays(today(), 3) };
    await expectCode(delegate(s.approver.ctx, { toMembershipId: s.approver.membershipId, ...range }), "VALIDATION");
    await expectCode(
      delegate(s.approver.ctx, {
        toMembershipId: s.delegate.membershipId,
        startDate: addDays(today(), -1),
        endDate: today(),
      }),
      "VALIDATION",
    );
    // Payroll runs go only to someone who can already see payroll.
    await expectCode(
      delegate(s.approver.ctx, { toMembershipId: s.plain.membershipId, subjectTypes: ["payroll_run"], ...range }),
      "VALIDATION",
    );
    // A plain employee may not delegate, for themselves or anyone else.
    await expectCode(delegate(s.plain.ctx, { toMembershipId: s.delegate.membershipId, ...range }), "FORBIDDEN");
    await expectCode(
      delegate(s.plain.ctx, {
        fromMembershipId: s.approver.membershipId,
        toMembershipId: s.delegate.membershipId,
        ...range,
      }),
      "FORBIDDEN",
    );
    const { delegationId } = await delegate(s.owner, {
      fromMembershipId: s.approver.membershipId,
      toMembershipId: s.delegate.membershipId,
      subjectTypes: ["leave_request"],
      ...range,
    });
    expect((await myDelegations(db(), s.approver.ctx)).given.map((d) => d.id)).toEqual([delegationId]);
  });

  it("a delegation that starts later is applied by the worker on its start date", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [{ resolver: { kind: "member", membershipId: s.approver.membershipId } }]);
    const r = await submit(s.requester.ctx);
    const tomorrow = addDays(today(), 1);
    const { delegationId, moved } = await delegate(s.approver.ctx, {
      toMembershipId: s.delegate.membershipId,
      startDate: tomorrow,
      endDate: addDays(tomorrow, 2),
    });
    expect(moved).toBe(0);
    expect((await openTasks(s.owner, r.instanceId))[0]?.assigneeMembershipId).toBe(s.approver.membershipId);

    await runWorkflowSla(platformClient(), new Date(`${tomorrow}T09:00:00+03:00`));
    expect((await openTasks(s.owner, r.instanceId))[0]?.assigneeMembershipId).toBe(s.delegate.membershipId);
    const row = await platformClient().delegation.findFirstOrThrow({ where: { id: delegationId } });
    expect(row.appliedAt).not.toBeNull();
  });
});

describe("reminders and escalation (D70)", () => {
  it("reminds once after the SLA, then moves the task to the fallback role", async () => {
    const s = await setup();
    await publishDefinition(s.owner, [
      {
        resolver: { kind: "member", membershipId: s.approver.membershipId },
        slaHours: 1,
        fallbackRoleId: s.t.roles.finance_approver,
      },
    ]);
    const r = await submit(s.requester.ctx);
    const [task] = await openTasks(s.owner, r.instanceId);
    expect(task!.dueAt).not.toBeNull();
    expect(task!.escalatesAt!.getTime() - task!.dueAt!.getTime()).toBe(HOUR);

    const start = task!.dueAt!.getTime();
    await runWorkflowSla(platformClient(), new Date(start + 30 * 60_000));
    await runWorkflowSla(platformClient(), new Date(start + 40 * 60_000));
    expect(await notificationsOf(s.t, s.approver.membershipId, "workflow.taskReminder")).toHaveLength(1);
    expect((await openTasks(s.owner, r.instanceId))[0]?.id).toBe(task!.id);

    await runWorkflowSla(platformClient(), new Date(start + HOUR + 60_000));
    const [moved] = await openTasks(s.owner, r.instanceId);
    expect(moved).toMatchObject({ assigneeMembershipId: s.fin.membershipId, escalationLevel: 1 });
    const old = await platformClient().workflowTask.findFirstOrThrow({ where: { id: task!.id } });
    expect(old.status).toBe("expired");
    const history = await actionsOf(s.t, r.instanceId);
    expect(history.at(-1)).toMatchObject({
      action: "escalate",
      actorMembershipId: null,
      onBehalfOfMembershipId: s.approver.membershipId,
    });
    expect(await notificationsOf(s.t, s.fin.membershipId, "workflow.taskEscalated")).toHaveLength(1);
    expect(await notificationsOf(s.t, s.approver.membershipId, "workflow.taskEscalatedAway")).toHaveLength(1);
    expect((await listMyOpenTasks(db(), s.fin.ctx))[0]?.escalationLevel).toBe(1);

    // The approver can no longer act; the new assignee completes it.
    await expectCode(decideTask(db(), s.approver.ctx, { taskId: task!.id, decision: "approved" }), "CONFLICT");
    expect((await decideTask(db(), s.fin.ctx, { taskId: moved!.id, decision: "approved" })).status).toBe("approved");
  });
});

function companyData(): CompanyInput {
  const n = String(Date.now() % 100_000_000).padStart(8, "0");
  return {
    nameAr: "شركة المسارات",
    nameEn: "Flows Co",
    crNumber: `41${n}`,
    vatNumber: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    timezone: "Asia/Riyadh",
    workWeek: [0, 1, 2, 3, 4],
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: "F",
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
  };
}

describe("workflow designer (MODULES O)", () => {
  it("saves flows per company and condition, and keeps one default flow active", async () => {
    const s = await setup();
    const { companyId } = await saveCompany(db(), s.owner, companyData());
    const steps = [{ resolver: { kind: "role" as const, roleId: s.t.roles.hr_admin } }];
    const base = { nameAr: "إجازة طويلة", nameEn: "Long leave", priority: 10, steps } as const;
    await saveDesignedDefinition(db(), s.owner, {
      ...base,
      subjectType: "leave_request",
      companyId,
      condition: { attr: "days", op: "gt", value: 5 },
    });
    const rows = await listDefinitions(db(), s.owner);
    expect(rows.find((d) => d.subjectType === "leave_request" && d.nameEn === "Long leave")).toBeTruthy();

    await expectCode(saveDesignedDefinition(db(), s.owner, { ...base, subjectType: "no_such_type" }), "NOT_FOUND");
    await expectCode(
      saveDesignedDefinition(db(), s.owner, { ...base, subjectType: "overtime", companyId: uuidv7() }),
      "NOT_FOUND",
    );
    await expectCode(saveDesignedDefinition(db(), s.plain.ctx, { ...base, subjectType: "overtime" }), "FORBIDDEN");

    const one = await saveDesignedDefinition(db(), s.owner, { ...base, subjectType: "overtime" });
    await expectCode(
      setDefinitionActive(db(), s.owner, { definitionId: one.definitionId, active: false }),
      "BUSINESS_RULE",
      "errors.workflow.lastDefinition",
    );
    const two = await saveDesignedDefinition(db(), s.owner, { ...base, subjectType: "overtime", nameEn: "Second" });
    await setDefinitionActive(db(), s.owner, { definitionId: one.definitionId, active: false });
    await expectCode(
      setDefinitionActive(db(), s.owner, { definitionId: two.definitionId, active: false }),
      "BUSINESS_RULE",
      "errors.workflow.lastDefinition",
    );
  });
});

describe("notification preferences (MODULES P, D71)", () => {
  it("shows the defaults, saves a choice, and keeps security email on", async () => {
    const s = await setup();
    const prefs = await myPreferences(db(), s.approver.ctx);
    const channels = (category: string) => prefs.find((p) => p.category === category)!.channels;
    expect(channels("approvals").email.enabled).toBe(true);
    expect(channels("attendance").email.enabled).toBe(false);
    expect(channels("account").email.mandatory).toBe(true);

    await setMyPreference(db(), s.approver.ctx, { category: "attendance", channel: "email", enabled: true });
    const after = await myPreferences(db(), s.approver.ctx);
    expect(after.find((p) => p.category === "attendance")!.channels.email.enabled).toBe(true);
    await expectCode(
      setMyPreference(db(), s.approver.ctx, { category: "account", channel: "email", enabled: false }),
      "BUSINESS_RULE",
      "errors.notifications.mandatory",
    );
    await expectCode(
      setMyPreference(db(), s.approver.ctx, { category: "nope", channel: "push", enabled: false }),
      "NOT_FOUND",
    );
  });
});

describe("email and push delivery (MODULES P AC, D72)", () => {
  function fakeMailer(failures = 0) {
    const sent: EmailMessage[] = [];
    let left = failures;
    return {
      sent,
      async send(message: EmailMessage) {
        if (left > 0) {
          left--;
          throw new Error("SMTP down");
        }
        sent.push(message);
        return { messageId: `m-${sent.length}` };
      },
    };
  }
  function fakePush(answer: (m: PushMessage) => PushTicket = () => ({ status: "ok", id: uniq("ticket") })) {
    const sent: PushMessage[] = [];
    const receipts: Record<string, PushReceipt> = {};
    const sender: PushSender & { sent: PushMessage[]; receiptsFor: Record<string, PushReceipt> } = {
      sent,
      receiptsFor: receipts,
      async send(messages) {
        sent.push(...messages);
        return messages.map(answer);
      },
      async receipts(ids) {
        return Object.fromEntries(ids.flatMap((id) => (receipts[id] ? [[id, receipts[id]]] : [])));
      },
    };
    return sender;
  }

  const notifyApprover = async (s: Setup) => {
    await withTenant(db(), { tenantId: s.t.tenantId, userId: s.t.owner.id }, (tx) =>
      notifyMember(tx, s.t.tenantId, {
        recipientMembershipId: s.approver.membershipId,
        category: "approvals",
        eventCode: "workflow.taskAssigned",
        params: { subject: "leave_request" },
        entityType: "workflow_instance",
        entityId: uuidv7(),
        linkPath: "/approvals",
      }),
    );
    const n = await platformClient().notification.findFirstOrThrow({
      where: { tenantId: s.t.tenantId, recipientMembershipId: s.approver.membershipId },
      orderBy: { createdAt: "desc" },
    });
    return n.id;
  };

  const addDevice = (s: Setup) =>
    withTenant(db(), { tenantId: s.t.tenantId, userId: s.approver.userId }, (tx) =>
      tx.pushDevice.create({
        data: { userId: s.approver.userId, expoPushToken: `ExponentPushToken[${uniq("d")}]`, platform: "ios" },
      }),
    );

  it("retries a failed email, sends each destination once, and follows the member's choices", async () => {
    const s = await setup();
    const device = await addDevice(s);
    const id = await notifyApprover(s);
    const mailer = fakeMailer(1);
    const push = fakePush();
    const deps = { db: platformClient(), mailer, push, appUrl: APP_URL };

    await expect(deliverNotification(deps, id)).rejects.toThrow("SMTP down");
    const failed = await platformClient().notificationDelivery.findFirstOrThrow({
      where: { notificationId: id, channel: "email" },
    });
    expect(failed).toMatchObject({ status: "failed", attempts: 1 });

    expect(await deliverNotification(deps, id)).toEqual({ email: "sent", push: 1 });
    expect(await deliverNotification(deps, id)).toEqual({ email: "already", push: 0 });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.text).toContain(`${APP_URL}/${s.t.slug}/approvals`);
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0]!.to).toBe(device.expoPushToken);

    // Receipts: an accepted message is recorded; a removed app disables the device.
    const ticket = await platformClient().notificationDelivery.findFirstOrThrow({
      where: { notificationId: id, channel: "push" },
    });
    push.receiptsFor[ticket.providerRef!] = {
      status: "error",
      message: "gone",
      details: { error: "DeviceNotRegistered" },
    };
    await checkPushReceipts({ db: platformClient(), push }, new Date(Date.now() + 20 * 60_000));
    expect(
      (await platformClient().pushDevice.findFirstOrThrow({ where: { id: device.id } })).disabledAt,
    ).not.toBeNull();

    // Push off for approvals (and the only device is gone anyway): email still goes.
    await addDevice(s);
    await setMyPreference(db(), s.approver.ctx, { category: "approvals", channel: "push", enabled: false });
    const second = await notifyApprover(s);
    expect(await deliverNotification(deps, second)).toEqual({ email: "sent", push: 0 });
    await setMyPreference(db(), s.approver.ctx, { category: "approvals", channel: "email", enabled: false });
    const third = await notifyApprover(s);
    expect(await deliverNotification(deps, third)).toEqual({ email: "skipped", push: 0 });
    expect(mailer.sent).toHaveLength(2);
  });

  it("disables a device Expo no longer knows and sends nothing for a suspended account", async () => {
    const s = await setup();
    const device = await addDevice(s);
    const push = fakePush(() => ({ status: "error", message: "gone", details: { error: "DeviceNotRegistered" } }));
    const deps = { db: platformClient(), mailer: fakeMailer(), push, appUrl: APP_URL };
    expect((await deliverNotification(deps, await notifyApprover(s))).push).toBe(0);
    expect(
      (await platformClient().pushDevice.findFirstOrThrow({ where: { id: device.id } })).disabledAt,
    ).not.toBeNull();

    const id = await notifyApprover(s);
    await withTenant(db(), { tenantId: s.t.tenantId, userId: s.t.owner.id }, (tx) =>
      tx.tenant.update({ where: { id: s.t.tenantId }, data: { status: "suspended" } }),
    );
    expect(await deliverNotification(deps, id)).toEqual({ email: "skipped", push: 0 });
  });
});
