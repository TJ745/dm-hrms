// TESTING.md §4 "Cross-tenant generator" (MODULES AC-X1): every DAL operation that takes a
// record ID, called with tenant A's context and a tenant B ID, answers NOT_FOUND and writes
// nothing. New DAL operations are added to OPERATIONS below; the suite runs each one.
import { withTenant } from "@dmhr/database";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { TenantContext } from "@/server/context";
import {
  getMember,
  listMembers,
  assignRole,
  deactivateMember,
  reactivateMember,
  removeRoleAssignment,
  resendInvitation,
  revokeInvitation,
  revokeMemberSessions,
  inviteMember,
} from "@/server/dal/members";
import { cloneRole, getRole, saveRole } from "@/server/dal/roles";
import { markNotificationsRead, openNotification } from "@/server/dal/notifications";
import {
  cancelInstance,
  decideTask,
  getInstance,
  reassignTask,
  resubmitInstance,
  saveWorkflowDefinition,
} from "@/server/dal/workflow";
import { listAuditLog } from "@/server/dal/audit-log";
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
  publishDefinition,
  submit,
} from "./fixtures";

type Foreign = {
  membershipId: string;
  roleId: string;
  assignmentId: string;
  invitationId: string;
  notificationId: string;
  instanceId: string;
  taskId: string;
  definitionId: string;
};

let A: TestTenant;
let B: TestTenant;
let ctxA: TenantContext;
let ownMemberA: string;
let foreign: Foreign;

async function auditCount(t: TestTenant) {
  return withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
    tx.auditLog.count({ where: { tenantId: t.tenantId } }),
  );
}

beforeAll(async () => {
  [A, B] = await Promise.all([createTenant(), createTenant()]);
  ctxA = await ownerContext(A);
  ownMemberA = (await addMember(A, ["employee"])).membershipId;

  // Tenant B: a member with a role, an open invitation, a pending approval with a task and a notification.
  const ctxB = await ownerContext(B);
  const memberB = await addMember(B, ["hr_admin"], { name: "Approver B" });
  const requesterB = await addMember(B, ["employee"], { name: "Requester B" });
  const assignment = await withTenant(db(), { tenantId: B.tenantId, userId: B.owner.id }, (tx) =>
    tx.membershipRole.findFirstOrThrow({ where: { tenantId: B.tenantId, membershipId: memberB.membershipId } }),
  );
  const { invitationId } = await inviteMember(
    db(),
    ctxB,
    {
      email: "invitee-b@example.com",
      roleGrants: [{ roleId: B.roles.employee, scope: { type: "tenant" }, includeSensitive: false }],
    },
    APP_URL,
  );
  const { definitionId } = await publishDefinition(ctxB, [
    { resolver: { kind: "role", roleId: B.roles.hr_admin }, mode: "single" },
  ]);
  const requesterCtx = await contextFor(requesterB.userId, B.slug);
  const { instanceId } = await submit(requesterCtx);
  const [task] = await openTasks(ctxB, instanceId);
  const notification = await withTenant(db(), { tenantId: B.tenantId, userId: B.owner.id }, (tx) =>
    tx.notification.findFirstOrThrow({ where: { tenantId: B.tenantId, recipientMembershipId: memberB.membershipId } }),
  );

  foreign = {
    membershipId: memberB.membershipId,
    roleId: B.roles.payroll_officer,
    assignmentId: assignment.id,
    invitationId,
    notificationId: notification.id,
    instanceId,
    taskId: task!.id,
    definitionId,
  };
});

afterAll(closeClients);

const tenantScope = { type: "tenant" as const };

/** Every DAL operation that accepts a record ID, called with tenant B's IDs. */
const OPERATIONS: [string, (ctx: TenantContext, f: Foreign) => Promise<unknown>][] = [
  ["getMember", (ctx, f) => getMember(db(), ctx, f.membershipId)],
  ["deactivateMember", (ctx, f) => deactivateMember(db(), ctx, f.membershipId)],
  ["reactivateMember", (ctx, f) => reactivateMember(db(), ctx, f.membershipId)],
  ["revokeMemberSessions", (ctx, f) => revokeMemberSessions(db(), ctx, f.membershipId)],
  [
    "assignRole: foreign member",
    (ctx, f) =>
      assignRole(db(), ctx, {
        membershipId: f.membershipId,
        roleId: A.roles.employee,
        scope: tenantScope,
        includeSensitive: false,
      }),
  ],
  [
    "assignRole: foreign role",
    (ctx, f) =>
      assignRole(db(), ctx, {
        membershipId: ownMemberA,
        roleId: f.roleId,
        scope: tenantScope,
        includeSensitive: false,
      }),
  ],
  ["removeRoleAssignment", (ctx, f) => removeRoleAssignment(db(), ctx, f.assignmentId)],
  [
    "inviteMember: foreign role",
    (ctx, f) =>
      inviteMember(
        db(),
        ctx,
        { email: "x@example.com", roleGrants: [{ roleId: f.roleId, scope: tenantScope, includeSensitive: false }] },
        APP_URL,
      ),
  ],
  ["resendInvitation", (ctx, f) => resendInvitation(db(), ctx, f.invitationId, APP_URL)],
  ["revokeInvitation", (ctx, f) => revokeInvitation(db(), ctx, f.invitationId)],
  ["getRole", (ctx, f) => getRole(db(), ctx, f.roleId)],
  [
    "saveRole: edit",
    (ctx, f) => saveRole(db(), ctx, { roleId: f.roleId, nameAr: "مخترق", nameEn: "Hijacked", permissions: [] }),
  ],
  ["cloneRole", (ctx, f) => cloneRole(db(), ctx, { roleId: f.roleId, nameAr: "نسخة", nameEn: "Copy" })],
  ["openNotification", (ctx, f) => openNotification(db(), ctx, f.notificationId)],
  ["getInstance", (ctx, f) => getInstance(db(), ctx, f.instanceId)],
  ["decideTask: approve", (ctx, f) => decideTask(db(), ctx, { taskId: f.taskId, decision: "approved" })],
  ["decideTask: reject", (ctx, f) => decideTask(db(), ctx, { taskId: f.taskId, decision: "rejected", comment: "x" })],
  ["cancelInstance", (ctx, f) => cancelInstance(db(), ctx, { instanceId: f.instanceId })],
  ["resubmitInstance", (ctx, f) => resubmitInstance(db(), ctx, { instanceId: f.instanceId })],
  [
    "reassignTask: foreign task",
    (ctx, f) => reassignTask(db(), ctx, { taskId: f.taskId, toMembershipId: ownMemberA, comment: "x" }),
  ],
  [
    "reassignTask: foreign assignee",
    async (ctx, f) => {
      // A task of tenant A, moved to a member of tenant B.
      const { instanceId } = await submit(await contextFor((await addMember(A, ["employee"])).userId, A.slug));
      const [task] = await openTasks(ctx, instanceId);
      return reassignTask(db(), ctx, { taskId: task!.id, toMembershipId: f.membershipId, comment: "x" });
    },
  ],
  [
    "saveWorkflowDefinition: edit",
    (ctx, f) =>
      saveWorkflowDefinition(db(), ctx, {
        definitionId: f.definitionId,
        subjectType: "test_subject",
        nameAr: "تعريف",
        nameEn: "Definition",
        steps: [{ resolver: { kind: "role", roleId: A.roles.hr_admin } }],
      }),
  ],
  [
    "saveWorkflowDefinition: foreign role",
    (ctx, f) =>
      saveWorkflowDefinition(db(), ctx, {
        subjectType: "test_subject",
        nameAr: "تعريف",
        nameEn: "Definition",
        steps: [{ resolver: { kind: "role", roleId: f.roleId } }],
      }),
  ],
  [
    "saveWorkflowDefinition: foreign member",
    (ctx, f) =>
      saveWorkflowDefinition(db(), ctx, {
        subjectType: "test_subject",
        nameAr: "تعريف",
        nameEn: "Definition",
        steps: [{ resolver: { kind: "member", membershipId: f.membershipId } }],
      }),
  ],
];

describe("cross-tenant access answers NOT_FOUND and writes nothing", () => {
  beforeAll(async () => {
    // Tenant A needs a definition for the "foreign assignee" case.
    await publishDefinition(ctxA, [{ resolver: { kind: "role", roleId: A.roles.hr_admin }, mode: "single" }]);
  });

  it.each(OPERATIONS)("%s", async (_name, op) => {
    const before = await auditCount(B);
    await expectCode(op(ctxA, foreign), "NOT_FOUND");
    expect(await auditCount(B)).toBe(before);
  });

  it("marking a foreign notification read changes nothing", async () => {
    expect(await markNotificationsRead(db(), ctxA, { ids: [foreign.notificationId] })).toEqual({ updated: 0 });
    const n = await withTenant(db(), { tenantId: B.tenantId, userId: B.owner.id }, (tx) =>
      tx.notification.findUniqueOrThrow({ where: { id: foreign.notificationId } }),
    );
    expect(n.readAt).toBeNull();
  });

  it("tenant B's records are untouched", async () => {
    await withTenant(db(), { tenantId: B.tenantId, userId: B.owner.id }, async (tx) => {
      const m = await tx.tenantMembership.findUniqueOrThrow({ where: { id: foreign.membershipId } });
      expect(m.status).toBe("active");
      expect(m.sessionsRevokedAt).toBeNull();
      const inv = await tx.invitation.findUniqueOrThrow({ where: { id: foreign.invitationId } });
      expect(inv.revokedAt).toBeNull();
      const instance = await tx.workflowInstance.findUniqueOrThrow({ where: { id: foreign.instanceId } });
      expect(instance.status).toBe("pending");
      const role = await tx.role.findUniqueOrThrow({ where: { id: foreign.roleId } });
      expect(role.nameEn).not.toBe("Hijacked");
    });
  });

  it("lists never include another tenant's rows", async () => {
    const members = await listMembers(db(), ctxA);
    expect(members.map((m) => m.membershipId)).not.toContain(foreign.membershipId);
    const log = await listAuditLog(db(), ctxA, { page: 1 });
    expect(log.items.every((e) => e.entityId !== foreign.instanceId)).toBe(true);
  });
});
