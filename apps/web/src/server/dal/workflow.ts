import "server-only";
import { type DbClient, Prisma, type Tx } from "@dmhr/database";
import { scopeContains } from "@dmhr/permissions";
import {
  type ApproverDirectory,
  type Condition,
  type Decision,
  type InstanceState,
  type Plan,
  type Step,
  type SubjectAttributes,
  type SubjectRef,
  WORKFLOW_STEPS_SCHEMA_VERSION,
  cancel as engineCancel,
  conditionSchema,
  decide as engineDecide,
  dueAt,
  escalatesAt,
  planFrom,
  reassign as engineReassign,
  resubmit as engineResubmit,
  selectDefinition,
  stepsSchema,
} from "@dmhr/workflows";
import { findDelegate } from "@dmhr/workflows/db";
import { localDate } from "@dmhr/business-logic";
import { z } from "zod";
import { audit } from "../audit";
import { type TenantContext, allows, inTenant, requirePermission, toScope } from "../context";
import { DomainError } from "../result";
import { EMPLOYEE_TZ, positionsOf } from "./employees/access";
import { signedLink } from "./files";
import { notify } from "./notifications";

// ---------------------------------------------------------------------------------------
// Subjects
// ---------------------------------------------------------------------------------------

/**
 * Modules that need approvals register their subject type here (leave in Phase 10, payroll
 * and loans in Phase 11…). `onFinished` runs in the same transaction as the final decision,
 * so the subject's status and the workflow's never disagree.
 */
export type SubjectHandler = {
  /** Path inside the tenant for the request's page, without the slug. */
  linkPath: (subjectId: string) => string;
  /**
   * What is being approved, for the request's page (shown to the requester, the approvers and
   * workflow admins only). Labels are i18n keys; values are plain text, dates or i18n keys.
   */
  describe?: (tx: Tx, ctx: TenantContext, subjectId: string) => Promise<SubjectDetail[]>;
  /** A file the requester attached (a correction's evidence), opened by those involved. */
  attachment?: (
    tx: Tx,
    ctx: TenantContext,
    subjectId: string,
  ) => Promise<{ storageKey: string; mimeType: string; originalName: string } | null>;
  onFinished?: (
    tx: Tx,
    ctx: TenantContext,
    event: {
      subjectId: string;
      instanceId: string;
      status: "approved" | "rejected" | "cancelled" | "changes_requested";
    },
  ) => Promise<void>;
};

export type SubjectDetail = { label: string; value: string | null; kind: "text" | "date" | "key" };

const subjects = new Map<string, SubjectHandler>();

export function registerSubject(type: string, handler: SubjectHandler): void {
  subjects.set(type, handler);
}

function handlerFor(type: string): SubjectHandler {
  return subjects.get(type) ?? { linkPath: () => "/approvals" };
}

/** What `workflow_instance.snapshot` holds: the steps followed and the subject they were evaluated on. */
const snapshotSchema = z.object({
  schemaVersion: z.number().int(),
  definitionId: z.uuid(),
  version: z.number().int(),
  steps: stepsSchema,
  attrs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  employeeId: z.uuid().nullable(),
});
type Snapshot = z.infer<typeof snapshotSchema>;

// ---------------------------------------------------------------------------------------
// Approver directory
// ---------------------------------------------------------------------------------------

/** Steps up a manager chain or a department tree before giving up (cycles are blocked on write). */
const MAX_CHAIN = 30;

/**
 * Finds approvers inside the tenant transaction (Phase 8: employees, reporting lines and
 * department heads). Managers and heads are read from employment records in effect today;
 * someone who has exited, or has no active account, is passed over for the next one up.
 * When nobody is found, the step's fallback applies.
 */
export function directory(tx: Tx, tenantId: string, now: Date = new Date()): ApproverDirectory {
  const activeMember = { status: "active" as const, isSupportGrant: false };
  const today = localDate(now, EMPLOYEE_TZ);
  const position = async (employeeId: string) =>
    (await positionsOf(tx, tenantId, [employeeId], today)).get(employeeId) ?? null;
  const current = async (employeeId: string) =>
    (await tx.employee.count({ where: { tenantId, id: employeeId, deletedAt: null, status: { not: "exited" } } })) ===
    1;
  const memberOf = async (employeeId: string) =>
    (await tx.tenantMembership.findFirst({ where: { tenantId, employeeId, ...activeMember }, select: { id: true } }))
      ?.id ?? null;
  /** The next manager up who is still employed. */
  const managerAbove = async (employeeId: string) => {
    let id: string | null = employeeId;
    for (let i = 0; i < MAX_CHAIN && id; i++) {
      id = (await position(id))?.managerEmployeeId ?? null;
      if (id && (await current(id))) return id;
    }
    return null;
  };
  return {
    manager: async (subject, levels) => {
      let id: string | null = subject.employeeId;
      for (let level = 0; level < levels && id; level++) id = await managerAbove(id);
      return id ? memberOf(id) : null;
    },
    departmentHead: async (subject) => {
      if (!subject.employeeId) return null;
      let departmentId: string | null = (await position(subject.employeeId))?.departmentId ?? null;
      for (let i = 0; i < MAX_CHAIN && departmentId; i++) {
        const d: { headEmployeeId: string | null; parentId: string | null } | null = await tx.department.findFirst({
          where: { tenantId, id: departmentId },
          select: { headEmployeeId: true, parentId: true },
        });
        if (!d) return null;
        if (d.headEmployeeId && d.headEmployeeId !== subject.employeeId && (await current(d.headEmployeeId))) {
          const m = await memberOf(d.headEmployeeId);
          if (m) return m;
        }
        departmentId = d.parentId;
      }
      return null;
    },
    roleHolders: async (roleId, subject) => {
      const rows = await tx.membershipRole.findMany({
        where: { tenantId, roleId, role: { active: true }, membership: activeMember },
        select: { membershipId: true, scopeType: true, companyId: true, branchId: true, departmentId: true },
      });
      const target = {
        companyId: typeof subject.attrs.companyId === "string" ? subject.attrs.companyId : null,
        branchId: typeof subject.attrs.branchId === "string" ? subject.attrs.branchId : null,
      };
      return rows.filter((r) => scopeContains(toScope(r), target)).map((r) => r.membershipId);
    },
    isActiveMember: async (membershipId) =>
      (await tx.tenantMembership.count({ where: { tenantId, id: membershipId, ...activeMember } })) === 1,
    accountOwners: async () => {
      const rows = await tx.membershipRole.findMany({
        where: { tenantId, role: { isOwnerRole: true }, membership: activeMember },
        select: { membershipId: true },
      });
      return rows.map((r) => r.membershipId);
    },
  };
}

// ---------------------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------------------

export const saveDefinitionInput = z.object({
  definitionId: z.uuid().optional(),
  subjectType: z.string().regex(/^[a-z_]{2,40}$/),
  companyId: z.uuid().nullable().default(null),
  nameAr: z.string().trim().min(2).max(100),
  nameEn: z.string().trim().min(2).max(100),
  priority: z.number().int().min(0).max(1000).default(0),
  condition: conditionSchema.nullable().default(null),
  steps: stepsSchema,
});
export type SaveDefinitionInput = z.input<typeof saveDefinitionInput>;

/**
 * Saves a definition and publishes its steps as a new version (MODULES O: a change applies
 * to new instances only; running instances keep their snapshot). The designer UI is Phase 14;
 * modules seed their default definitions through this function.
 */
export async function saveWorkflowDefinition(
  db: DbClient,
  ctx: TenantContext,
  raw: SaveDefinitionInput,
): Promise<{ definitionId: string; version: number }> {
  requirePermission(ctx, "workflow.definition.manage");
  const input = saveDefinitionInput.parse(raw);

  return inTenant(db, ctx, async (tx) => {
    if (
      input.companyId &&
      (await tx.company.count({ where: { tenantId: ctx.tenantId, id: input.companyId } })) === 0
    ) {
      throw new DomainError("NOT_FOUND");
    }
    for (const step of input.steps) {
      for (const roleId of [step.resolver.kind === "role" ? step.resolver.roleId : null, step.fallbackRoleId]) {
        if (roleId && (await tx.role.count({ where: { tenantId: ctx.tenantId, id: roleId, active: true } })) === 0) {
          throw new DomainError("NOT_FOUND");
        }
      }
      if (
        step.resolver.kind === "member" &&
        !(await directory(tx, ctx.tenantId, ctx.now()).isActiveMember(step.resolver.membershipId))
      ) {
        throw new DomainError("NOT_FOUND");
      }
    }

    let definitionId = input.definitionId;
    if (definitionId) {
      const updated = await tx.workflowDefinition.updateMany({
        where: { tenantId: ctx.tenantId, id: definitionId, subjectType: input.subjectType },
        data: {
          companyId: input.companyId,
          nameAr: input.nameAr,
          nameEn: input.nameEn,
          priority: input.priority,
          condition: input.condition ?? Prisma.DbNull,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) throw new DomainError("NOT_FOUND");
    } else {
      const created = await tx.workflowDefinition.create({
        data: {
          tenantId: ctx.tenantId,
          subjectType: input.subjectType,
          companyId: input.companyId,
          nameAr: input.nameAr,
          nameEn: input.nameEn,
          priority: input.priority,
          condition: input.condition ?? Prisma.DbNull,
        },
        select: { id: true },
      });
      definitionId = created.id;
    }
    const last = await tx.workflowDefinitionVersion.findFirst({
      where: { tenantId: ctx.tenantId, definitionId },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    const version = (last?.version ?? 0) + 1;
    await tx.workflowDefinitionVersion.create({
      data: {
        tenantId: ctx.tenantId,
        definitionId,
        version,
        steps: input.steps as Prisma.InputJsonValue,
        schemaVersion: WORKFLOW_STEPS_SCHEMA_VERSION,
        publishedAt: ctx.now(),
      },
    });
    await audit(tx, ctx, {
      action: "workflow_definition.publish",
      entityType: "workflow_definition",
      entityId: definitionId,
      changes: { version: [version - 1 || null, version], steps: input.steps },
    });
    return { definitionId, version };
  });
}

/**
 * A module's default definition (MODULES O: "preset flows"), created the first time a subject
 * of that type is submitted and the tenant has none. Tenants change it in the designer
 * (Phase 14); a running instance keeps its snapshot. Runs in the caller's transaction.
 */
export async function ensureDefaultDefinition(
  tx: Tx,
  ctx: TenantContext,
  preset: { subjectType: string; nameAr: string; nameEn: string; steps: Step[] },
): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`workflow-default:${ctx.tenantId}:${preset.subjectType}`}))::text`;
  const exists = await tx.workflowDefinition.count({
    where: { tenantId: ctx.tenantId, subjectType: preset.subjectType },
  });
  if (exists > 0) return;
  const steps = stepsSchema.parse(preset.steps);
  const definition = await tx.workflowDefinition.create({
    data: { tenantId: ctx.tenantId, subjectType: preset.subjectType, nameAr: preset.nameAr, nameEn: preset.nameEn },
    select: { id: true },
  });
  await tx.workflowDefinitionVersion.create({
    data: {
      tenantId: ctx.tenantId,
      definitionId: definition.id,
      version: 1,
      steps: steps as Prisma.InputJsonValue,
      schemaVersion: WORKFLOW_STEPS_SCHEMA_VERSION,
      publishedAt: ctx.now(),
    },
  });
  await audit(tx, ctx, {
    action: "workflow_definition.preset",
    entityType: "workflow_definition",
    entityId: definition.id,
    changes: { subjectType: preset.subjectType, version: [null, 1], steps },
  });
}

/**
 * The preset flow (MODULES O "preset flows", D51): the employee's manager, then HR admins. Nobody
 * found at a step falls back to HR admins, then account owners; the requester never approves
 * their own request.
 */
export async function managerThenHrSteps(tx: Tx, tenantId: string): Promise<Step[]> {
  const hrAdmin = await tx.role.findFirst({
    where: { tenantId, templateCode: "hr_admin", active: true },
    select: { id: true },
  });
  const fallback = hrAdmin ? { fallbackRoleId: hrAdmin.id } : {};
  const steps: Step[] = [{ resolver: { kind: "manager", levels: 1 }, mode: "single", ...fallback }];
  if (hrAdmin) steps.push({ resolver: { kind: "role", roleId: hrAdmin.id }, mode: "single" });
  return steps;
}

// ---------------------------------------------------------------------------------------
// Instances
// ---------------------------------------------------------------------------------------

export type StartInput = {
  subjectType: string;
  subjectId: string;
  attrs: SubjectAttributes;
  employeeId?: string | null;
  companyId?: string | null;
};

export type StartResult = { instanceId: string; status: "pending" | "approved" };

/**
 * Submits a subject for approval, inside the subject module's own transaction (so the request
 * and its workflow are created together). The requester is the acting member.
 */
export async function startWorkflow(tx: Tx, ctx: TenantContext, input: StartInput): Promise<StartResult> {
  const definitions = await tx.workflowDefinition.findMany({
    where: {
      tenantId: ctx.tenantId,
      subjectType: input.subjectType,
      active: true,
      OR: [{ companyId: null }, ...(input.companyId ? [{ companyId: input.companyId }] : [])],
    },
    select: {
      id: true,
      priority: true,
      condition: true,
      versions: { where: { publishedAt: { not: null } }, orderBy: { version: "desc" }, take: 1 },
    },
  });
  const candidates = definitions
    .filter((d) => d.versions.length > 0)
    .map((d) => ({ ...d, condition: d.condition === null ? null : (conditionSchema.parse(d.condition) as Condition) }));
  const chosen = selectDefinition(candidates, input.attrs);
  if (!chosen) throw new DomainError("BUSINESS_RULE", "errors.workflow.noDefinition");
  const version = chosen.versions[0]!;
  const steps = stepsSchema.parse(version.steps);

  const snapshot: Snapshot = {
    schemaVersion: WORKFLOW_STEPS_SCHEMA_VERSION,
    definitionId: chosen.id,
    version: version.version,
    steps,
    attrs: { ...input.attrs },
    employeeId: input.employeeId ?? null,
  };
  const subject: SubjectRef = {
    type: input.subjectType,
    id: input.subjectId,
    attrs: snapshot.attrs,
    employeeId: snapshot.employeeId,
  };
  const plan = await planFrom(steps, 0, subject, ctx.membershipId, directory(tx, ctx.tenantId, ctx.now()));
  if (plan.kind === "no_approver") throw new DomainError("BUSINESS_RULE", "errors.workflow.noApprover");

  let instanceId: string;
  try {
    const instance = await tx.workflowInstance.create({
      data: {
        tenantId: ctx.tenantId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        definitionVersionId: version.id,
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        status: plan.kind === "approved" ? "approved" : "pending",
        currentStep: plan.kind === "assign" ? plan.stepIndex : steps.length,
        requesterMembershipId: ctx.membershipId,
        completedAt: plan.kind === "approved" ? ctx.now() : null,
      },
      select: { id: true },
    });
    instanceId = instance.id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new DomainError("CONFLICT", "errors.workflow.alreadyPending");
    }
    throw error;
  }

  await tx.workflowAction.create({
    data: { tenantId: ctx.tenantId, instanceId, actorMembershipId: ctx.membershipId, action: "submit" },
  });
  await applyPlan(
    tx,
    ctx,
    {
      instanceId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      steps,
      requester: ctx.membershipId,
      attrs: snapshot.attrs,
    },
    plan,
  );
  await audit(tx, ctx, {
    action: "workflow.submit",
    entityType: "workflow_instance",
    entityId: instanceId,
    changes: { subjectType: input.subjectType, subjectId: input.subjectId, definitionVersion: version.version },
  });
  return { instanceId, status: plan.kind === "approved" ? "approved" : "pending" };
}

type InstanceRef = {
  instanceId: string;
  subjectType: string;
  subjectId: string;
  steps: readonly Step[];
  requester: string;
  attrs: SubjectAttributes;
};

/**
 * Records skipped steps, then creates the next step's tasks and tells the approvers. An
 * approver with a delegation in effect gets nothing: the task goes to the delegate (D69).
 */
async function applyPlan(tx: Tx, ctx: TenantContext, ref: InstanceRef, plan: Plan): Promise<void> {
  for (const stepIndex of plan.skipped) {
    await tx.workflowAction.create({
      data: { tenantId: ctx.tenantId, instanceId: ref.instanceId, action: "skip", comment: `step:${stepIndex}` },
    });
  }
  if (plan.kind !== "assign") return;
  const step = ref.steps[plan.stepIndex]!;
  const due = dueAt(step, ctx.now());
  const today = localDate(ctx.now(), EMPLOYEE_TZ);
  const companyId = typeof ref.attrs.companyId === "string" ? ref.attrs.companyId : null;
  const given = new Set<string>();
  for (const approver of plan.assignees) {
    const delegate = await findDelegate(tx, {
      tenantId: ctx.tenantId,
      membershipId: approver,
      subjectType: ref.subjectType,
      companyId,
      requester: ref.requester,
      today,
    });
    const assignee = delegate ?? approver;
    if (given.has(assignee)) continue;
    given.add(assignee);
    await tx.workflowTask.create({
      data: {
        tenantId: ctx.tenantId,
        instanceId: ref.instanceId,
        stepIndex: plan.stepIndex,
        assigneeMembershipId: assignee,
        delegatedFromMembershipId: delegate ? approver : null,
        dueAt: due,
        escalatesAt: escalatesAt(step.slaHours, due),
      },
    });
    await notify(tx, ctx.tenantId, {
      recipientMembershipId: assignee,
      category: "approvals",
      eventCode: "workflow.taskAssigned",
      params: { subjectType: ref.subjectType },
      entityType: "workflow_instance",
      entityId: ref.instanceId,
      linkPath: `/approvals/${ref.instanceId}`,
    });
  }
}

/** Locks the instance (serialising concurrent decisions) and loads its state. */
async function loadState(tx: Tx, tenantId: string, instanceId: string) {
  await tx.$queryRaw`SELECT id FROM workflow_instance WHERE id = ${instanceId}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
  const instance = await tx.workflowInstance.findFirst({
    where: { tenantId, id: instanceId },
    include: { tasks: { select: { id: true, stepIndex: true, assigneeMembershipId: true, status: true } } },
  });
  if (!instance) throw new DomainError("NOT_FOUND");
  const snapshot = snapshotSchema.parse(instance.snapshot);
  const state: InstanceState = {
    status: instance.status,
    currentStep: instance.currentStep,
    requester: instance.requesterMembershipId,
    steps: snapshot.steps,
    tasks: instance.tasks.map((t) => ({
      id: t.id,
      stepIndex: t.stepIndex,
      assignee: t.assigneeMembershipId,
      status: t.status,
    })),
  };
  return { instance, snapshot, state };
}

const FINISH_EVENTS = {
  approved: "workflow.requestApproved",
  rejected: "workflow.requestRejected",
  changes_requested: "workflow.changesRequested",
  cancelled: "workflow.requestCancelled",
} as const;

async function finish(
  tx: Tx,
  ctx: TenantContext,
  instance: { id: string; subjectType: string; subjectId: string; requesterMembershipId: string },
  status: "approved" | "rejected" | "cancelled" | "changes_requested",
) {
  await tx.workflowInstance.update({
    where: { id: instance.id },
    data: {
      status,
      completedAt: status === "changes_requested" ? null : ctx.now(),
      version: { increment: 1 },
    },
  });
  await handlerFor(instance.subjectType).onFinished?.(tx, ctx, {
    subjectId: instance.subjectId,
    instanceId: instance.id,
    status,
  });
  if (status !== "cancelled") {
    await notify(tx, ctx.tenantId, {
      recipientMembershipId: instance.requesterMembershipId,
      category: "requests",
      eventCode: FINISH_EVENTS[status],
      params: { subjectType: instance.subjectType },
      entityType: "workflow_instance",
      entityId: instance.id,
      linkPath: `/approvals/${instance.id}`,
    });
  }
}

/**
 * An approver decides (approve, reject, request changes). Concurrency-safe: the instance row
 * is locked and the task update only matches an open task, so a task completes once (MODULES O).
 * Repeating the same decision on the same task is a no-op success (idempotent retries).
 */
export async function decideTask(
  db: DbClient,
  ctx: TenantContext,
  input: { taskId: string; decision: Decision; comment?: string | null },
): Promise<{ instanceId: string; status: string }> {
  return inTenant(db, ctx, async (tx) => {
    const task = await tx.workflowTask.findFirst({
      where: { tenantId: ctx.tenantId, id: input.taskId, assigneeMembershipId: ctx.membershipId },
      select: { instanceId: true, status: true, outcome: true, delegatedFromMembershipId: true },
    });
    if (!task) throw new DomainError("NOT_FOUND");
    const { instance, snapshot, state } = await loadState(tx, ctx.tenantId, task.instanceId);

    const current = await tx.workflowTask.findFirstOrThrow({
      where: { id: input.taskId },
      select: { status: true, outcome: true },
    });
    if (current.status === "completed" && current.outcome === input.decision) {
      return { instanceId: instance.id, status: instance.status };
    }

    const result = engineDecide(state, input.taskId, ctx.membershipId, input.decision);
    if (!result.ok)
      throw new DomainError(result.error, result.error === "CONFLICT" ? "errors.workflow.taskClosed" : undefined);

    const done = await tx.workflowTask.updateMany({
      where: { tenantId: ctx.tenantId, id: input.taskId, status: "open" },
      data: { status: "completed", outcome: result.outcome, completedAt: ctx.now(), version: { increment: 1 } },
    });
    if (done.count !== 1) throw new DomainError("CONFLICT", "errors.workflow.taskClosed");
    if (result.cancelTasks.length > 0) {
      await tx.workflowTask.updateMany({
        where: { tenantId: ctx.tenantId, id: { in: result.cancelTasks }, status: "open" },
        data: { status: "cancelled", completedAt: ctx.now(), version: { increment: 1 } },
      });
    }
    const actionType =
      input.decision === "approved" ? "approve" : input.decision === "rejected" ? "reject" : "request_changes";
    await tx.workflowAction.create({
      data: {
        tenantId: ctx.tenantId,
        instanceId: instance.id,
        taskId: input.taskId,
        actorMembershipId: ctx.membershipId,
        // D69: a delegate acts on the original approver's behalf, and the history says so.
        onBehalfOfMembershipId: task.delegatedFromMembershipId,
        action: actionType,
        comment: input.comment ?? null,
      },
    });

    let status: string = instance.status;
    if (result.next.kind === "finish") {
      status = result.next.status;
      await finish(tx, ctx, instance, result.next.status as "rejected" | "changes_requested");
    } else if (result.next.kind === "advance") {
      const subject: SubjectRef = {
        type: instance.subjectType,
        id: instance.subjectId,
        attrs: snapshot.attrs,
        employeeId: snapshot.employeeId,
      };
      const plan = await planFrom(
        snapshot.steps,
        result.next.fromStep,
        subject,
        instance.requesterMembershipId,
        directory(tx, ctx.tenantId, ctx.now()),
      );
      if (plan.kind === "no_approver") throw new DomainError("BUSINESS_RULE", "errors.workflow.noApprover");
      const ref = {
        instanceId: instance.id,
        subjectType: instance.subjectType,
        subjectId: instance.subjectId,
        steps: snapshot.steps,
        requester: instance.requesterMembershipId,
        attrs: snapshot.attrs,
      };
      if (plan.kind === "assign") {
        await tx.workflowInstance.update({
          where: { id: instance.id },
          data: { currentStep: plan.stepIndex, version: { increment: 1 } },
        });
        await applyPlan(tx, ctx, ref, plan);
      } else {
        await applyPlan(tx, ctx, ref, plan);
        status = "approved";
        await finish(tx, ctx, instance, "approved");
      }
    }
    await audit(tx, ctx, {
      action: `workflow.${actionType}`,
      entityType: "workflow_instance",
      entityId: instance.id,
      changes: { taskId: input.taskId, status: [instance.status, status] },
    });
    return { instanceId: instance.id, status };
  });
}

/** The requester withdraws a pending request. */
export async function cancelInstance(
  db: DbClient,
  ctx: TenantContext,
  input: { instanceId: string; comment?: string | null },
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const { instance, state } = await loadState(tx, ctx.tenantId, input.instanceId);
    const result = engineCancel(state, ctx.membershipId);
    if (!result.ok) throw new DomainError(result.error);
    await tx.workflowTask.updateMany({
      where: { tenantId: ctx.tenantId, id: { in: result.cancelTasks }, status: "open" },
      data: { status: "cancelled", completedAt: ctx.now(), version: { increment: 1 } },
    });
    await tx.workflowAction.create({
      data: {
        tenantId: ctx.tenantId,
        instanceId: instance.id,
        actorMembershipId: ctx.membershipId,
        action: "cancel",
        comment: input.comment ?? null,
      },
    });
    await finish(tx, ctx, instance, "cancelled");
    for (const t of state.tasks.filter((t) => result.cancelTasks.includes(t.id))) {
      await notify(tx, ctx.tenantId, {
        recipientMembershipId: t.assignee,
        category: "approvals",
        eventCode: FINISH_EVENTS.cancelled,
        params: { subjectType: instance.subjectType },
        entityType: "workflow_instance",
        entityId: instance.id,
        linkPath: `/approvals/${instance.id}`,
      });
    }
    await audit(tx, ctx, { action: "workflow.cancel", entityType: "workflow_instance", entityId: instance.id });
  });
}

/** The requester sends the request back after changes were requested: the flow restarts. */
export async function resubmitInstance(
  db: DbClient,
  ctx: TenantContext,
  input: { instanceId: string; comment?: string | null },
): Promise<void> {
  try {
    await inTenant(db, ctx, async (tx) => {
      const { instance, snapshot, state } = await loadState(tx, ctx.tenantId, input.instanceId);
      const result = engineResubmit(state, ctx.membershipId);
      if (!result.ok) throw new DomainError(result.error);
      const subject: SubjectRef = {
        type: instance.subjectType,
        id: instance.subjectId,
        attrs: snapshot.attrs,
        employeeId: snapshot.employeeId,
      };
      const plan = await planFrom(snapshot.steps, 0, subject, ctx.membershipId, directory(tx, ctx.tenantId, ctx.now()));
      if (plan.kind === "no_approver") throw new DomainError("BUSINESS_RULE", "errors.workflow.noApprover");
      await tx.workflowInstance.update({
        where: { id: instance.id },
        data: {
          status: plan.kind === "approved" ? "approved" : "pending",
          currentStep: plan.kind === "assign" ? plan.stepIndex : snapshot.steps.length,
          completedAt: plan.kind === "approved" ? ctx.now() : null,
          version: { increment: 1 },
        },
      });
      await tx.workflowAction.create({
        data: {
          tenantId: ctx.tenantId,
          instanceId: instance.id,
          actorMembershipId: ctx.membershipId,
          action: "resubmit",
          comment: input.comment ?? null,
        },
      });
      const ref = {
        instanceId: instance.id,
        subjectType: instance.subjectType,
        subjectId: instance.subjectId,
        steps: snapshot.steps,
        requester: ctx.membershipId,
        attrs: snapshot.attrs,
      };
      await applyPlan(tx, ctx, ref, plan);
      if (plan.kind === "approved") await finish(tx, ctx, instance, "approved");
      await audit(tx, ctx, { action: "workflow.resubmit", entityType: "workflow_instance", entityId: instance.id });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new DomainError("CONFLICT", "errors.workflow.alreadyPending");
    }
    throw error;
  }
}

/** An admin moves an open task to another member (MODULES O), with a reason. */
export async function reassignTask(
  db: DbClient,
  ctx: TenantContext,
  input: { taskId: string; toMembershipId: string; comment: string },
): Promise<void> {
  requirePermission(ctx, "workflow.admin");
  await inTenant(db, ctx, async (tx) => {
    const task = await tx.workflowTask.findFirst({
      where: { tenantId: ctx.tenantId, id: input.taskId },
      select: { instanceId: true },
    });
    if (!task) throw new DomainError("NOT_FOUND");
    if (!(await directory(tx, ctx.tenantId, ctx.now()).isActiveMember(input.toMembershipId)))
      throw new DomainError("NOT_FOUND");
    const { instance, state } = await loadState(tx, ctx.tenantId, task.instanceId);
    const result = engineReassign(state, input.taskId, input.toMembershipId);
    if (!result.ok) {
      if (result.error === "SELF_APPROVAL") throw new DomainError("BUSINESS_RULE", "errors.workflow.selfApproval");
      if (result.error === "SAME_ASSIGNEE") throw new DomainError("BUSINESS_RULE", "errors.workflow.sameAssignee");
      throw new DomainError(result.error);
    }
    const closed = await tx.workflowTask.updateMany({
      where: { tenantId: ctx.tenantId, id: result.cancelTask, status: "open" },
      data: { status: "cancelled", completedAt: ctx.now(), version: { increment: 1 } },
    });
    if (closed.count !== 1) throw new DomainError("CONFLICT", "errors.workflow.taskClosed");
    const step = state.steps[result.stepIndex]!;
    const created = await tx.workflowTask.create({
      data: {
        tenantId: ctx.tenantId,
        instanceId: instance.id,
        stepIndex: result.stepIndex,
        assigneeMembershipId: input.toMembershipId,
        delegatedFromMembershipId: result.from,
        dueAt: dueAt(step, ctx.now()),
        escalatesAt: escalatesAt(step.slaHours, dueAt(step, ctx.now())),
      },
      select: { id: true },
    });
    await tx.workflowAction.create({
      data: {
        tenantId: ctx.tenantId,
        instanceId: instance.id,
        taskId: created.id,
        actorMembershipId: ctx.membershipId,
        onBehalfOfMembershipId: result.from,
        action: "reassign",
        comment: input.comment,
      },
    });
    await notify(tx, ctx.tenantId, {
      recipientMembershipId: input.toMembershipId,
      category: "approvals",
      eventCode: "workflow.taskAssigned",
      params: { subjectType: instance.subjectType },
      entityType: "workflow_instance",
      entityId: instance.id,
      linkPath: `/approvals/${instance.id}`,
    });
    await audit(tx, ctx, {
      action: "workflow.reassign",
      entityType: "workflow_instance",
      entityId: instance.id,
      changes: { assignee: [result.from, input.toMembershipId] },
    });
  });
}

// ---------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------

export type InboxItem = {
  taskId: string;
  instanceId: string;
  subjectType: string;
  requesterName: string;
  stepIndex: number;
  createdAt: Date;
  dueAt: Date | null;
  /** Set when the task came by delegation (D69): the approver it was meant for. */
  onBehalfOfName: string | null;
  /** How many times it moved up after its SLA (D70). */
  escalationLevel: number;
};

/** The approvals inbox: the member's open tasks (index tenant_id, assignee, status). */
export async function listMyOpenTasks(db: DbClient, ctx: TenantContext): Promise<InboxItem[]> {
  const { rows, names } = await inTenant(db, ctx, async (tx) => {
    const rows = await tx.workflowTask.findMany({
      where: { tenantId: ctx.tenantId, assigneeMembershipId: ctx.membershipId, status: "open" },
      orderBy: { createdAt: "asc" },
      take: 200,
      select: {
        id: true,
        stepIndex: true,
        createdAt: true,
        dueAt: true,
        delegatedFromMembershipId: true,
        escalationLevel: true,
        instance: {
          select: { id: true, subjectType: true, requester: { select: { user: { select: { name: true } } } } },
        },
      },
    });
    const from = [...new Set(rows.flatMap((r) => (r.delegatedFromMembershipId ? [r.delegatedFromMembershipId] : [])))];
    const members = from.length
      ? await tx.tenantMembership.findMany({
          where: { tenantId: ctx.tenantId, id: { in: from } },
          select: { id: true, user: { select: { name: true } } },
        })
      : [];
    return { rows, names: new Map(members.map((m) => [m.id, m.user.name])) };
  });
  return rows.map((r) => ({
    taskId: r.id,
    instanceId: r.instance.id,
    subjectType: r.instance.subjectType,
    requesterName: r.instance.requester.user.name,
    stepIndex: r.stepIndex,
    createdAt: r.createdAt,
    dueAt: r.dueAt,
    onBehalfOfName: r.delegatedFromMembershipId ? (names.get(r.delegatedFromMembershipId) ?? null) : null,
    escalationLevel: r.escalationLevel,
  }));
}

export async function countMyOpenTasks(db: DbClient, ctx: TenantContext): Promise<number> {
  return inTenant(db, ctx, (tx) =>
    tx.workflowTask.count({
      where: { tenantId: ctx.tenantId, assigneeMembershipId: ctx.membershipId, status: "open" },
    }),
  );
}

export type InstanceDetail = {
  id: string;
  subjectType: string;
  subjectId: string;
  status: string;
  requesterName: string;
  isRequester: boolean;
  createdAt: Date;
  completedAt: Date | null;
  stepCount: number;
  currentStep: number;
  myOpenTaskId: string | null;
  openTasks: {
    taskId: string;
    assigneeName: string;
    assigneeMembershipId: string;
    stepIndex: number;
    dueAt: Date | null;
  }[];
  timeline: {
    id: string;
    action: string;
    actorName: string | null;
    onBehalfOfName: string | null;
    comment: string | null;
    at: Date;
  }[];
  linkPath: string;
  details: SubjectDetail[];
  hasAttachment: boolean;
};

/**
 * One request's approval history. Visible to the requester, to anyone who had a task on it,
 * and to workflow admins; to everyone else it doesn't exist.
 */
export async function getInstance(db: DbClient, ctx: TenantContext, instanceId: string): Promise<InstanceDetail> {
  const row = await inTenant(db, ctx, (tx) =>
    tx.workflowInstance.findFirst({
      where: { tenantId: ctx.tenantId, id: instanceId },
      include: {
        requester: { select: { user: { select: { name: true } } } },
        tasks: {
          select: {
            id: true,
            stepIndex: true,
            status: true,
            dueAt: true,
            assigneeMembershipId: true,
            assignee: { select: { user: { select: { name: true } } } },
          },
        },
        actions: {
          orderBy: { at: "asc" },
          select: {
            id: true,
            action: true,
            comment: true,
            at: true,
            onBehalfOfMembershipId: true,
            actor: { select: { user: { select: { name: true } } } },
          },
        },
      },
    }),
  );
  if (!row) throw new DomainError("NOT_FOUND");
  assertInvolved(ctx, row);

  const names = new Map(row.tasks.map((t) => [t.assigneeMembershipId, t.assignee.user.name]));
  const snapshot = snapshotSchema.safeParse(row.snapshot);
  const open = row.tasks.filter((t) => t.status === "open");
  return {
    id: row.id,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    status: row.status,
    requesterName: row.requester.user.name,
    isRequester: row.requesterMembershipId === ctx.membershipId,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
    stepCount: snapshot.success ? snapshot.data.steps.length : 0,
    currentStep: row.currentStep,
    myOpenTaskId: open.find((t) => t.assigneeMembershipId === ctx.membershipId)?.id ?? null,
    openTasks: open.map((t) => ({
      taskId: t.id,
      assigneeName: t.assignee.user.name,
      assigneeMembershipId: t.assigneeMembershipId,
      stepIndex: t.stepIndex,
      dueAt: t.dueAt,
    })),
    timeline: row.actions.map((a) => ({
      id: a.id,
      action: a.action,
      actorName: a.actor?.user.name ?? null,
      onBehalfOfName: a.onBehalfOfMembershipId ? (names.get(a.onBehalfOfMembershipId) ?? null) : null,
      comment: a.comment,
      at: a.at,
    })),
    linkPath: handlerFor(row.subjectType).linkPath(row.subjectId),
    details: await describeSubject(db, ctx, row.subjectType, row.subjectId),
    hasAttachment:
      handlerFor(row.subjectType).attachment !== undefined &&
      (await inTenant(db, ctx, (tx) => handlerFor(row.subjectType).attachment!(tx, ctx, row.subjectId))) !== null,
  };
}

/** The requester, anyone who had a task on the request, and workflow admins. */
function assertInvolved(
  ctx: TenantContext,
  row: { requesterMembershipId: string; tasks: { assigneeMembershipId: string }[] },
): void {
  const involved =
    row.requesterMembershipId === ctx.membershipId ||
    row.tasks.some((t) => t.assigneeMembershipId === ctx.membershipId) ||
    allows(ctx, "workflow.admin");
  if (!involved) throw new DomainError("NOT_FOUND");
}

/**
 * A short-lived link to the request's attachment for someone involved in it, or NOT_FOUND.
 * Each opening is audited, like a document's (MODULES F).
 */
export async function instanceAttachmentLink(
  db: DbClient,
  ctx: TenantContext,
  input: { instanceId: string; disposition: "inline" | "attachment" },
): Promise<{ url: string }> {
  const file = await inTenant(db, ctx, async (tx) => {
    const row = await tx.workflowInstance.findFirst({
      where: { tenantId: ctx.tenantId, id: input.instanceId },
      select: {
        subjectType: true,
        subjectId: true,
        requesterMembershipId: true,
        tasks: { select: { assigneeMembershipId: true } },
      },
    });
    if (!row) throw new DomainError("NOT_FOUND");
    assertInvolved(ctx, row);
    const found = await handlerFor(row.subjectType).attachment?.(tx, ctx, row.subjectId);
    if (!found) throw new DomainError("NOT_FOUND");
    await audit(tx, ctx, {
      action: input.disposition === "inline" ? "workflow.attachment.view" : "workflow.attachment.download",
      entityType: "workflow_instance",
      entityId: input.instanceId,
      changes: { subjectType: row.subjectType },
    });
    return found;
  });
  return { url: await signedLink(ctx.tenantId, file, input.disposition) };
}

async function describeSubject(db: DbClient, ctx: TenantContext, type: string, id: string): Promise<SubjectDetail[]> {
  const describe = handlerFor(type).describe;
  return describe ? inTenant(db, ctx, (tx) => describe(tx, ctx, id)) : [];
}

/** Requests the member submitted, newest first. */
export async function listMyRequests(db: DbClient, ctx: TenantContext) {
  return inTenant(db, ctx, (tx) =>
    tx.workflowInstance.findMany({
      where: { tenantId: ctx.tenantId, requesterMembershipId: ctx.membershipId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, subjectType: true, status: true, createdAt: true, completedAt: true },
    }),
  );
}
