import { type Prisma, type Tx, uuidv7 } from "@dmhr/database";
import {
  type Grant,
  type PermissionCode,
  type Scope,
  PERMISSION_CODES,
  can,
  isPermissionCode,
  resolveAccess,
  scopeContains,
} from "@dmhr/permissions";
import { z } from "zod";
import { type Step, stepsSchema } from "./definition";
import { delegationCovers, escalatesAt, subjectInfo } from "./subjects";

/**
 * The parts of the engine that read the database and are shared by the web app (in the
 * member's tenant transaction, RLS on) and the worker (the platform role, every query
 * filtered by tenant): delegation (D69), reminders and escalation (D70).
 */

const HOUR = 3_600_000;
const MAX_CHAIN = 30;
const activeMember = { status: "active" as const, isSupportGrant: false };

export type NotifyInput = {
  recipientMembershipId: string;
  category: "approvals";
  eventCode: string;
  params: Record<string, string | number>;
  entityType: "workflow_instance";
  entityId: string;
  linkPath: string;
};
export type Notify = (tx: Tx, tenantId: string, input: NotifyInput) => Promise<void>;

/**
 * An in-app notification and its outbox event, for callers without the app's `notify` (the
 * worker). Deactivated members get nothing new.
 */
export const notifyMember: Notify = async (tx, tenantId, input) => {
  const recipient = await tx.tenantMembership.findFirst({
    where: { tenantId, id: input.recipientMembershipId, status: "active" },
    select: { userId: true },
  });
  if (!recipient) return;
  const id = uuidv7();
  await tx.notification.create({
    data: {
      id,
      tenantId,
      recipientMembershipId: input.recipientMembershipId,
      category: input.category,
      eventCode: input.eventCode,
      params: input.params as Prisma.InputJsonObject,
      entityType: input.entityType,
      entityId: input.entityId,
      linkPath: input.linkPath,
    },
    select: { id: true },
  });
  await tx.outboxEvent.createMany({
    data: [
      {
        tenantId,
        type: "notification.created",
        payload: { notificationId: id, userId: recipient.userId, membershipId: input.recipientMembershipId },
      },
    ],
  });
};

const assigned = (
  instanceId: string,
  subjectType: string,
): Omit<NotifyInput, "recipientMembershipId" | "eventCode"> => ({
  category: "approvals",
  params: { subjectType },
  entityType: "workflow_instance",
  entityId: instanceId,
  linkPath: `/approvals/${instanceId}`,
});

// ---------------------------------------------------------------------------------------
// Access (D69: sensitive subjects only go to a delegate who can already see them)
// ---------------------------------------------------------------------------------------

function toScope(a: {
  scopeType: "tenant" | "company" | "branch" | "department";
  companyId: string | null;
  branchId: string | null;
  departmentId: string | null;
}): Scope {
  switch (a.scopeType) {
    case "company":
      return { type: "company", companyId: a.companyId as string };
    case "branch":
      return { type: "branch", branchId: a.branchId as string };
    case "department":
      return { type: "department", departmentId: a.departmentId as string };
    default:
      return { type: "tenant" };
  }
}

/** Does an active member hold the permission at the company (the app's PERMISSIONS §2 rule)? */
export async function canSee(
  tx: Tx,
  tenantId: string,
  membershipId: string,
  code: PermissionCode,
  companyId: string | null,
): Promise<boolean> {
  const member = await tx.tenantMembership.findFirst({
    where: { tenantId, id: membershipId, ...activeMember },
    select: { employeeId: true },
  });
  if (!member) return false;
  const rows = await tx.membershipRole.findMany({
    where: { tenantId, membershipId, role: { active: true } },
    select: {
      roleId: true,
      scopeType: true,
      companyId: true,
      branchId: true,
      departmentId: true,
      includeSensitive: true,
      role: { select: { isOwnerRole: true, sensitiveOptIn: true, permissions: { select: { permissionCode: true } } } },
    },
  });
  const grants: Grant[] = rows.map((a) => ({
    roleId: a.roleId,
    permissions: a.role.isOwnerRole
      ? PERMISSION_CODES
      : a.role.permissions.map((p) => p.permissionCode).filter(isPermissionCode),
    scope: toScope(a),
    sensitiveOptIn: a.role.sensitiveOptIn,
    includeSensitive: a.includeSensitive,
  }));
  const access = resolveAccess({
    isOwner: rows.some((r) => r.role.isOwnerRole),
    employeeId: member.employeeId,
    enabledModules: ["core", "payroll", "loans", "settlements"],
    grants,
  });
  return can(access, code, { companyId });
}

/** Can the delegate take this subject type at this company (D69)? */
export async function mayStandIn(
  tx: Tx,
  tenantId: string,
  membershipId: string,
  subjectType: string,
  companyId: string | null,
): Promise<boolean> {
  const sensitive = subjectInfo(subjectType)?.sensitive ?? null;
  return sensitive === null || canSee(tx, tenantId, membershipId, sensitive, companyId);
}

// ---------------------------------------------------------------------------------------
// Delegation (D69)
// ---------------------------------------------------------------------------------------

/**
 * Who gets a task meant for `membershipId`: the delegate of a delegation in effect today that
 * covers the subject, or null to keep the approver. One hop only (a delegate's own delegation
 * isn't followed). Never the requester, and for sensitive subjects only someone who can see them.
 */
export async function findDelegate(
  tx: Tx,
  input: {
    tenantId: string;
    membershipId: string;
    subjectType: string;
    companyId: string | null;
    requester: string;
    today: string;
  },
): Promise<string | null> {
  const day = new Date(`${input.today}T00:00:00Z`);
  const rows = await tx.delegation.findMany({
    where: {
      tenantId: input.tenantId,
      fromMembershipId: input.membershipId,
      revokedAt: null,
      startDate: { lte: day },
      endDate: { gte: day },
      to: activeMember,
    },
    orderBy: { createdAt: "desc" },
    select: { toMembershipId: true, subjectTypes: true },
  });
  for (const d of rows) {
    if (!delegationCovers(d.subjectTypes, input.subjectType)) continue;
    if (d.toMembershipId === input.requester) continue;
    if (!(await mayStandIn(tx, input.tenantId, d.toMembershipId, input.subjectType, input.companyId))) continue;
    return d.toMembershipId;
  }
  return null;
}

const snapshotSchema = z.object({
  steps: stepsSchema,
  attrs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  employeeId: z.uuid().nullable(),
});

const companyOf = (attrs: Record<string, unknown>) => (typeof attrs.companyId === "string" ? attrs.companyId : null);

/**
 * When a delegation starts, the approver's open tasks it covers move to the delegate (D69):
 * each is closed and a new one opened for the delegate at the same step, keeping its due date.
 * Tasks the delegate can't take stay. Marks the delegation applied; a second call does nothing.
 */
export async function applyDelegation(
  tx: Tx,
  input: { tenantId: string; delegationId: string; now: Date; today: string; notify: Notify },
): Promise<number> {
  const { tenantId, now } = input;
  const day = new Date(`${input.today}T00:00:00Z`);
  const d = await tx.delegation.findFirst({
    where: {
      tenantId,
      id: input.delegationId,
      revokedAt: null,
      appliedAt: null,
      startDate: { lte: day },
      endDate: { gte: day },
    },
  });
  if (!d) return 0;
  const toActive =
    (await tx.tenantMembership.count({ where: { tenantId, id: d.toMembershipId, ...activeMember } })) === 1;
  let moved = 0;
  if (toActive) {
    const tasks = await tx.workflowTask.findMany({
      where: { tenantId, assigneeMembershipId: d.fromMembershipId, status: "open" },
      select: {
        id: true,
        instanceId: true,
        stepIndex: true,
        dueAt: true,
        escalatesAt: true,
        escalationLevel: true,
        instance: { select: { subjectType: true, snapshot: true, requesterMembershipId: true, status: true } },
      },
    });
    for (const t of tasks) {
      if (t.instance.status !== "pending" || !delegationCovers(d.subjectTypes, t.instance.subjectType)) continue;
      if (t.instance.requesterMembershipId === d.toMembershipId) continue;
      const snapshot = snapshotSchema.safeParse(t.instance.snapshot);
      const companyId = snapshot.success ? companyOf(snapshot.data.attrs) : null;
      if (!(await mayStandIn(tx, tenantId, d.toMembershipId, t.instance.subjectType, companyId))) continue;
      const already = await tx.workflowTask.count({
        where: {
          tenantId,
          instanceId: t.instanceId,
          stepIndex: t.stepIndex,
          assigneeMembershipId: d.toMembershipId,
          status: "open",
        },
      });
      const closed = await tx.workflowTask.updateMany({
        where: { tenantId, id: t.id, status: "open" },
        data: { status: "cancelled", completedAt: now, version: { increment: 1 } },
      });
      if (closed.count !== 1) continue;
      let taskId: string | null = null;
      if (already === 0) {
        taskId = uuidv7();
        await tx.workflowTask.create({
          data: {
            id: taskId,
            tenantId,
            instanceId: t.instanceId,
            stepIndex: t.stepIndex,
            assigneeMembershipId: d.toMembershipId,
            delegatedFromMembershipId: d.fromMembershipId,
            dueAt: t.dueAt,
            escalatesAt: t.escalatesAt,
            escalationLevel: t.escalationLevel,
          },
          select: { id: true },
        });
      }
      await tx.workflowAction.create({
        data: {
          id: uuidv7(),
          tenantId,
          instanceId: t.instanceId,
          taskId,
          actorMembershipId: null,
          onBehalfOfMembershipId: d.fromMembershipId,
          action: "delegate",
          comment: `delegation:${d.id}`,
        },
        select: { id: true },
      });
      if (taskId) {
        await input.notify(tx, tenantId, {
          recipientMembershipId: d.toMembershipId,
          eventCode: "workflow.taskAssigned",
          ...assigned(t.instanceId, t.instance.subjectType),
        });
      }
      moved++;
    }
  }
  await tx.delegation.updateMany({ where: { tenantId, id: d.id, appliedAt: null }, data: { appliedAt: now } });
  return moved;
}

// ---------------------------------------------------------------------------------------
// Reminders and escalation (D70)
// ---------------------------------------------------------------------------------------

/** The member's manager today (the next one up who is still employed), as a member. */
async function managerOf(tx: Tx, tenantId: string, membershipId: string, today: string): Promise<string | null> {
  const m = await tx.tenantMembership.findFirst({
    where: { tenantId, id: membershipId },
    select: { employeeId: true },
  });
  let id: string | null = m?.employeeId ?? null;
  for (let i = 0; i < MAX_CHAIN && id; i++) {
    const rows: { manager: string | null }[] = await tx.$queryRaw`
      SELECT r.manager_employee_id::text AS manager
        FROM employment_record r
       WHERE r.tenant_id = ${tenantId}::uuid AND r.employee_id = ${id}::uuid
       ORDER BY (r.effective_from <= ${today}::date) DESC,
                CASE WHEN r.effective_from <= ${today}::date THEN r.effective_from END DESC,
                r.effective_from ASC
       LIMIT 1`;
    id = rows[0]?.manager ?? null;
    if (!id) return null;
    const current = await tx.employee.count({
      where: { tenantId, id, deletedAt: null, status: { not: "exited" } },
    });
    if (current === 1) {
      const member = await tx.tenantMembership.findFirst({
        where: { tenantId, employeeId: id, ...activeMember },
        select: { id: true },
      });
      return member?.id ?? null;
    }
  }
  return null;
}

async function roleHolders(
  tx: Tx,
  tenantId: string,
  roleId: string,
  attrs: Record<string, unknown>,
): Promise<string[]> {
  const rows = await tx.membershipRole.findMany({
    where: { tenantId, roleId, role: { active: true }, membership: activeMember },
    select: { membershipId: true, scopeType: true, companyId: true, branchId: true, departmentId: true },
  });
  const target = {
    companyId: typeof attrs.companyId === "string" ? attrs.companyId : null,
    branchId: typeof attrs.branchId === "string" ? attrs.branchId : null,
  };
  return rows.filter((r) => scopeContains(toScope(r), target)).map((r) => r.membershipId);
}

/**
 * Where an overdue task goes (D70): the approver's own manager; else the step's fallback role
 * (the HR Admin role when the step has none) within the subject's scope; else the account
 * owners. Never the requester or the current approver.
 */
export async function escalationTargets(
  tx: Tx,
  input: {
    tenantId: string;
    assignee: string;
    requester: string;
    step: Step;
    attrs: Record<string, unknown>;
    today: string;
  },
): Promise<string[]> {
  const { tenantId } = input;
  const eligible = (ids: string[]) => [...new Set(ids)].filter((id) => id !== input.requester && id !== input.assignee);
  const manager = await managerOf(tx, tenantId, input.assignee, input.today);
  if (manager && eligible([manager]).length === 1) return [manager];
  const roleId =
    input.step.fallbackRoleId ??
    (await tx.role.findFirst({ where: { tenantId, templateCode: "hr_admin", active: true }, select: { id: true } }))
      ?.id;
  if (roleId) {
    const holders = eligible(await roleHolders(tx, tenantId, roleId, input.attrs));
    if (holders.length > 0) return holders;
  }
  const owners = await tx.membershipRole.findMany({
    where: { tenantId, role: { isOwnerRole: true }, membership: activeMember },
    select: { membershipId: true },
  });
  return eligible(owners.map((o) => o.membershipId));
}

/** Reminds the approver once that the SLA has passed. */
export async function remindTask(
  tx: Tx,
  input: { tenantId: string; taskId: string; now: Date; notify: Notify },
): Promise<boolean> {
  const task = await tx.workflowTask.findFirst({
    where: { tenantId: input.tenantId, id: input.taskId, status: "open", remindedAt: null, dueAt: { lte: input.now } },
    select: { assigneeMembershipId: true, instanceId: true, instance: { select: { subjectType: true } } },
  });
  if (!task) return false;
  const done = await tx.workflowTask.updateMany({
    where: { tenantId: input.tenantId, id: input.taskId, status: "open", remindedAt: null },
    data: { remindedAt: input.now },
  });
  if (done.count !== 1) return false;
  await input.notify(tx, input.tenantId, {
    recipientMembershipId: task.assigneeMembershipId,
    eventCode: "workflow.taskReminder",
    ...assigned(task.instanceId, task.instance.subjectType),
  });
  return true;
}

/**
 * Moves an open task whose escalation time has passed (D70). The old task expires; the new
 * approvers (or their delegates) get a task at the same step, with a fresh SLA, and the
 * history records the escalation by the system. With nobody to escalate to, the task stays
 * and isn't escalated again.
 */
export async function escalateTask(
  tx: Tx,
  input: { tenantId: string; taskId: string; now: Date; today: string; notify: Notify },
): Promise<boolean> {
  const { tenantId, now } = input;
  const head = await tx.workflowTask.findFirst({
    where: { tenantId, id: input.taskId },
    select: { instanceId: true },
  });
  if (!head) return false;
  await tx.$queryRaw`SELECT id FROM workflow_instance WHERE id = ${head.instanceId}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
  const task = await tx.workflowTask.findFirst({
    where: { tenantId, id: input.taskId, status: "open", escalatesAt: { lte: now } },
    select: {
      stepIndex: true,
      assigneeMembershipId: true,
      escalationLevel: true,
      instance: { select: { id: true, status: true, subjectType: true, snapshot: true, requesterMembershipId: true } },
    },
  });
  if (!task || task.instance.status !== "pending") return false;
  const snapshot = snapshotSchema.parse(task.instance.snapshot);
  const step = snapshot.steps[task.stepIndex];
  if (!step) return false;
  const instanceId = task.instance.id;
  const requester = task.instance.requesterMembershipId;
  const subjectType = task.instance.subjectType;
  const companyId = companyOf(snapshot.attrs);

  const busy = new Set(
    (
      await tx.workflowTask.findMany({
        where: { tenantId, instanceId, stepIndex: task.stepIndex, status: "open" },
        select: { assigneeMembershipId: true },
      })
    ).map((t) => t.assigneeMembershipId),
  );
  const targets = (
    await escalationTargets(tx, {
      tenantId,
      assignee: task.assigneeMembershipId,
      requester,
      step,
      attrs: snapshot.attrs,
      today: input.today,
    })
  ).filter((id) => !busy.has(id));
  if (targets.length === 0) {
    await tx.workflowTask.updateMany({
      where: { tenantId, id: input.taskId, status: "open" },
      data: { escalatesAt: null, version: { increment: 1 } },
    });
    return false;
  }

  const closed = await tx.workflowTask.updateMany({
    where: { tenantId, id: input.taskId, status: "open" },
    data: { status: "expired", completedAt: now, version: { increment: 1 } },
  });
  if (closed.count !== 1) return false;
  const due = step.slaHours ? new Date(now.getTime() + step.slaHours * HOUR) : null;
  const created: string[] = [];
  for (const target of targets) {
    const delegate = await findDelegate(tx, {
      tenantId,
      membershipId: target,
      subjectType,
      companyId,
      requester,
      today: input.today,
    });
    const assignee = delegate && !busy.has(delegate) ? delegate : target;
    if (busy.has(assignee)) continue;
    busy.add(assignee);
    const id = uuidv7();
    await tx.workflowTask.create({
      data: {
        id,
        tenantId,
        instanceId,
        stepIndex: task.stepIndex,
        assigneeMembershipId: assignee,
        delegatedFromMembershipId: assignee === target ? null : target,
        dueAt: due,
        escalatesAt: escalatesAt(step.slaHours, due),
        escalationLevel: task.escalationLevel + 1,
      },
      select: { id: true },
    });
    created.push(id);
    await input.notify(tx, tenantId, {
      recipientMembershipId: assignee,
      eventCode: "workflow.taskEscalated",
      ...assigned(instanceId, subjectType),
    });
  }
  await tx.workflowAction.create({
    data: {
      id: uuidv7(),
      tenantId,
      instanceId,
      taskId: created[0] ?? null,
      actorMembershipId: null,
      onBehalfOfMembershipId: task.assigneeMembershipId,
      action: "escalate",
      comment: `level:${task.escalationLevel + 1}`,
    },
    select: { id: true },
  });
  await input.notify(tx, tenantId, {
    recipientMembershipId: task.assigneeMembershipId,
    eventCode: "workflow.taskEscalatedAway",
    ...assigned(instanceId, subjectType),
  });
  return true;
}
