// TESTING.md §4 "Escalation" (PERMISSIONS §7): granting what you don't hold is rejected, only
// owners touch the owner role, and the last owner can't be removed.
import { withTenant } from "@dmhr/database";
import { afterAll, describe, expect, it } from "vitest";
import { requirePermission } from "@/server/context";
import { assignRole, deactivateMember, getMember, removeRoleAssignment } from "@/server/dal/members";
import { cloneRole, getRole, saveRole } from "@/server/dal/roles";
import { addMember, closeClients, contextFor, createTenant, db, expectCode, ownerContext, uniq } from "./fixtures";

afterAll(closeClients);
const tenantScope = { type: "tenant" as const };

describe("no privilege escalation (§7.1, MODULES D AC2)", () => {
  it("an HR admin can't create a role with a permission they don't hold", async () => {
    const t = await createTenant();
    const hr = await contextFor((await addMember(t, ["hr_admin"])).userId, t.slug);
    expect(() => requirePermission(hr, "payroll.run.lock")).toThrow();
    await expectCode(
      saveRole(db(), hr, {
        nameAr: uniq("قفل"),
        nameEn: uniq("Locker"),
        permissions: ["employee.view", "payroll.run.lock"],
      }),
      "FORBIDDEN",
      "errors.roles.escalation",
    );
    // …but can create one from permissions they hold.
    const ok = await saveRole(db(), hr, {
      nameAr: uniq("عرض"),
      nameEn: uniq("Viewer"),
      permissions: ["employee.view"],
    });
    expect(ok.roleId).toBeTruthy();
  });

  it("can't add a permission they lack to an existing role, but can remove one", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const { roleId } = await saveRole(db(), owner, {
      nameAr: uniq("رواتب"),
      nameEn: uniq("Payroll+"),
      permissions: ["employee.view", "payroll.run.lock"],
    });
    const hr = await contextFor((await addMember(t, ["hr_admin"])).userId, t.slug);
    const role = await getRole(db(), hr, roleId);
    await expectCode(
      saveRole(db(), hr, {
        roleId,
        expectedVersion: role.version,
        nameAr: role.nameAr,
        nameEn: role.nameEn,
        permissions: [...role.permissions, "payroll.run.process"],
      }),
      "FORBIDDEN",
    );
    await saveRole(db(), hr, {
      roleId,
      expectedVersion: role.version,
      nameAr: role.nameAr,
      nameEn: role.nameEn,
      permissions: ["employee.view"],
    });
    expect((await getRole(db(), hr, roleId)).permissions).toEqual(["employee.view"]);
  });

  it("can't assign a role holding permissions they lack (Payroll Officer), nor clone it", async () => {
    const t = await createTenant();
    const hr = await contextFor((await addMember(t, ["hr_admin"])).userId, t.slug);
    const m = await addMember(t, ["employee"]);
    await expectCode(
      assignRole(db(), hr, {
        membershipId: m.membershipId,
        roleId: t.roles.payroll_officer,
        scope: tenantScope,
        includeSensitive: false,
      }),
      "FORBIDDEN",
      "errors.roles.escalation",
    );
    await expectCode(
      cloneRole(db(), hr, { roleId: t.roles.payroll_officer, nameAr: uniq("نسخة"), nameEn: uniq("Copy") }),
      "FORBIDDEN",
    );
  });

  it("an owner can grant anything; scopes other than the tenant don't exist yet", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const m = await addMember(t, ["employee"]);
    await assignRole(db(), owner, {
      membershipId: m.membershipId,
      roleId: t.roles.payroll_officer,
      scope: tenantScope,
      includeSensitive: false,
    });
    await expectCode(
      assignRole(db(), owner, {
        membershipId: m.membershipId,
        roleId: t.roles.hr_officer,
        scope: { type: "company", companyId: "0193b3c4-0000-7000-8000-000000000001" },
        includeSensitive: false,
      }),
      "NOT_FOUND",
    );
    await expectCode(
      assignRole(db(), owner, {
        membershipId: m.membershipId,
        roleId: t.roles.payroll_officer,
        scope: tenantScope,
        includeSensitive: false,
      }),
      "BUSINESS_RULE",
      "errors.members.alreadyAssigned",
    );
  });

  it("sensitive opt-in: the Auditor's audit access applies only when the assignment includes it (Q11)", async () => {
    const t = await createTenant();
    const plain = await contextFor((await addMember(t, ["auditor"])).userId, t.slug);
    const sensitive = await contextFor((await addMember(t, ["auditor"], { includeSensitive: true })).userId, t.slug);
    expect(() => requirePermission(plain, "audit.view")).toThrow();
    expect(() => requirePermission(sensitive, "audit.view")).not.toThrow();
    expect(() => requirePermission(plain, "audit.login.view")).not.toThrow();
  });
});

describe("the owner role (§7.2, §7.3)", () => {
  it("only owners grant the owner role", async () => {
    const t = await createTenant();
    const hr = await contextFor((await addMember(t, ["hr_admin"])).userId, t.slug);
    const m = await addMember(t, ["employee"]);
    await expectCode(
      assignRole(db(), hr, {
        membershipId: m.membershipId,
        roleId: t.roles.account_owner,
        scope: tenantScope,
        includeSensitive: false,
      }),
      "FORBIDDEN",
      "errors.roles.ownerOnly",
    );
    await assignRole(db(), await ownerContext(t), {
      membershipId: m.membershipId,
      roleId: t.roles.account_owner,
      scope: tenantScope,
      includeSensitive: false,
    });
    expect((await getMember(db(), hr, m.membershipId)).isOwner).toBe(true);
  });

  it("non-owners can't deactivate an owner", async () => {
    const t = await createTenant();
    const hr = await contextFor((await addMember(t, ["hr_admin"])).userId, t.slug);
    const ownerMembership = (await ownerContext(t)).membershipId;
    await expectCode(deactivateMember(db(), hr, ownerMembership), "FORBIDDEN", "errors.roles.ownerOnly");
  });

  it("the owner role can't be edited", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const role = await getRole(db(), owner, t.roles.account_owner);
    await expectCode(
      saveRole(db(), owner, { roleId: role.id, nameAr: role.nameAr, nameEn: role.nameEn, permissions: [] }),
      "FORBIDDEN",
      "errors.roles.ownerRoleLocked",
    );
  });

  it("the last owner can't lose the role or be deactivated; with a second owner it's allowed", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const assignment = await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
      tx.membershipRole.findFirstOrThrow({
        where: { tenantId: t.tenantId, membershipId: owner.membershipId, roleId: t.roles.account_owner },
      }),
    );
    await expectCode(removeRoleAssignment(db(), owner, assignment.id), "BUSINESS_RULE", "errors.members.lastOwner");
    await expectCode(deactivateMember(db(), owner, owner.membershipId), "BUSINESS_RULE", "errors.members.notYourself");

    const second = await addMember(t, ["account_owner"]);
    const secondCtx = await contextFor(second.userId, t.slug);
    await expectCode(
      deactivateMember(db(), secondCtx, second.membershipId),
      "BUSINESS_RULE",
      "errors.members.notYourself",
    );
    await removeRoleAssignment(db(), secondCtx, assignment.id);
    expect((await getMember(db(), secondCtx, owner.membershipId)).isOwner).toBe(false);
  });

  it("two owners removing each other at the same moment leave one owner (row lock)", async () => {
    const t = await createTenant();
    const first = await ownerContext(t);
    const second = await addMember(t, ["account_owner"]);
    const secondCtx = await contextFor(second.userId, t.slug);
    const results = await Promise.allSettled([
      deactivateMember(db(), first, second.membershipId),
      deactivateMember(db(), secondCtx, first.membershipId),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const owners = await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
      tx.membershipRole.count({
        where: { tenantId: t.tenantId, role: { isOwnerRole: true }, membership: { status: "active" } },
      }),
    );
    expect(owners).toBe(1);
  });
});
