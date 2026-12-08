// Phase 6 (MODULES A) through the web DAL: plan features and limits enforced server-side,
// support access, restricted (cancelled) workspaces, billing actions, the hosted test checkout,
// export, the platform console's permission checks and tenant isolation of the new calls.
import { createHash } from "node:crypto";
import { putSetting } from "@dmhr/billing";
import { uuidv7, withTenant } from "@dmhr/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allows, requireFeature, requirePermission } from "@/server/context";
import { billingOverview, invoiceXml, saveBillingProfile, startSubscribe } from "@/server/dal/billing";
import { exportableDatasets, exportDataset } from "@/server/dal/export";
import { acceptInvitation, assignRole, deactivateMember, inviteMember, reactivateMember } from "@/server/dal/members";
import { completeTestCheckout, openTestCheckout, receivePaymentWebhook } from "@/server/dal/payments";
import * as consoleDal from "@/server/dal/platform/console";
import type { PlatformContext } from "@/server/dal/platform/context";
import { decideSupportGrant, listSupportGrants, revokeSupportGrant } from "@/server/dal/support";
import { resolveTenantContext } from "@/server/context";
import { billingService } from "@/server/platform/billing";
import { requestSupportAccess } from "@/server/platform/console";
import {
  APP_URL,
  addMember,
  closeClients,
  contextFor,
  createTenant,
  createUser,
  db,
  expectCode,
  outboxFor,
  ownerContext,
  platformClient,
  type TestTenant,
} from "./fixtures";

afterAll(closeClients);

const META = { ip: "203.0.113.30", userAgent: "vitest", requestId: null };
const PROFILE = {
  legalName: "Test Buyer Co",
  vatNumber: "300000000000003",
  crNumber: null,
  street: "Olaya Street",
  building: "1234",
  district: "Al Olaya",
  city: "Riyadh",
  postalCode: "12211",
  billingEmail: "billing@example.com",
};

let planVersion: Record<string, string> = {};

beforeAll(async () => {
  const platform = platformClient();
  await putSetting(
    platform,
    "seller",
    {
      nameAr: "شركة دي إم للبرمجيات",
      nameEn: "Dm Software Co",
      vatNumber: "399999999900003",
      crNumber: "1010010000",
      address: {
        street: "King Fahd Road",
        buildingNumber: "1234",
        district: "Al Olaya",
        city: "Riyadh",
        postalCode: "12211",
        country: "SA",
      },
    },
    null,
  );
  const versions = await platform.planVersion.findMany({
    where: { publishedAt: { not: null } },
    include: { plan: true },
  });
  planVersion = Object.fromEntries(versions.map((v) => [v.plan.code, v.id]));
});

/** Moves a tenant onto a plan, as a paid subscription would. */
async function putOnPlan(t: TestTenant, code: string) {
  await platformClient().subscription.update({
    where: { tenantId: t.tenantId },
    data: { planVersionId: planVersion[code]! },
  });
}

async function setOverride(t: TestTenant, data: { feature?: [string, boolean]; adminUsers?: number }) {
  if (data.feature) {
    const [featureCode, enabled] = data.feature;
    await platformClient().tenantFeatureOverride.upsert({
      where: { tenantId_featureCode: { tenantId: t.tenantId, featureCode } },
      create: { tenantId: t.tenantId, featureCode, enabled, reason: "test" },
      update: { enabled },
    });
  }
  if (data.adminUsers !== undefined) {
    await platformClient().tenantLimitOverride.upsert({
      where: { tenantId_limitCode: { tenantId: t.tenantId, limitCode: "admin_users" } },
      create: { tenantId: t.tenantId, limitCode: "admin_users", value: data.adminUsers, reason: "test" },
      update: { value: data.adminUsers },
    });
  }
}

const tenantGrant = (roleId: string) => ({ roleId, scope: { type: "tenant" as const }, includeSensitive: false });

/** The tenant's audit rows, read as the app role: the platform role may only append to the log. */
function auditRows(tenantId: string, userId: string, action: string) {
  return withTenant(db(), { tenantId, userId }, (tx) => tx.auditLog.findMany({ where: { tenantId, action } }));
}

describe("feature restriction (MODULES A AC3)", () => {
  it("refuses a module outside the plan, even to the owner, and an override turns it on", async () => {
    const t = await createTenant();
    await putOnPlan(t, "essentials");
    let owner = await ownerContext(t);
    expect(() => requirePermission(owner, "payroll.view")).toThrowError(/FEATURE_DISABLED/);
    expect(() => requireFeature(owner, "payroll")).toThrowError(/FEATURE_DISABLED/);
    expect(allows(owner, "payroll.view")).toBe(false);
    // In the plan: allowed.
    expect(() => requirePermission(owner, "leave.view")).not.toThrow();

    await setOverride(t, { feature: ["payroll", true] });
    owner = await ownerContext(t);
    expect(() => requirePermission(owner, "payroll.view")).not.toThrow();

    await setOverride(t, { feature: ["leave", false] });
    owner = await ownerContext(t);
    expect(() => requirePermission(owner, "leave.view")).toThrowError(/FEATURE_DISABLED/);
  });

  it("gives the trial every feature", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    expect(() => requireFeature(owner, "payroll")).not.toThrow();
    expect(owner.entitlements?.status).toBe("trialing");
  });
});

describe("admin users limit (D39)", () => {
  it("refuses invitations, assignments, acceptance and reactivation past the limit; self-service is free", async () => {
    const t = await createTenant();
    await setOverride(t, { adminUsers: 2 });
    // The owner is one admin user; an HR officer takes the other place.
    const hr = await addMember(t, ["hr_officer"]);
    const ctx = await ownerContext(t);
    await expectCode(
      inviteMember(db(), ctx, { email: "x@example.com", roleGrants: [tenantGrant(t.roles.hr_officer)] }, APP_URL),
      "LIMIT_REACHED",
      "errors.limits.adminUsers",
    );
    // Self-service only (the Employee role): not an admin user.
    await inviteMember(
      db(),
      ctx,
      { email: `${uuidv7()}@example.com`, roleGrants: [tenantGrant(t.roles.employee)] },
      APP_URL,
    );
    const plain = await addMember(t, ["employee"]);
    await expectCode(
      assignRole(db(), ctx, {
        membershipId: plain.membershipId,
        roleId: t.roles.payroll_officer,
        scope: { type: "tenant" },
        includeSensitive: false,
      }),
      "LIMIT_REACHED",
    );

    // Deactivate the HR officer, invite an admin into the freed place, then reactivating is refused.
    await deactivateMember(db(), ctx, hr.membershipId);
    const invitee = await createUser("Invitee");
    await inviteMember(db(), ctx, { email: invitee.email, roleGrants: [tenantGrant(t.roles.hr_admin)] }, APP_URL);
    const events = await outboxFor(t.tenantId, "email.send");
    const token = (events.at(-1)!.payload as { params: { link: string } }).params.link.split("/invite/")[1]!;
    await acceptInvitation(db(), { token, user: invitee, meta: META });
    await expectCode(reactivateMember(db(), await ownerContext(t), hr.membershipId), "LIMIT_REACHED");

    // An open invitation is refused on acceptance once the limit is lowered under it.
    await setOverride(t, { adminUsers: 3 });
    const late = await createUser("Late");
    await inviteMember(
      db(),
      await ownerContext(t),
      { email: late.email, roleGrants: [tenantGrant(t.roles.hr_officer)] },
      APP_URL,
    );
    const lateEvents = await outboxFor(t.tenantId, "email.send");
    const lateToken = (lateEvents.at(-1)!.payload as { params: { link: string } }).params.link.split("/invite/")[1]!;
    await setOverride(t, { adminUsers: 2 });
    await expectCode(acceptInvitation(db(), { token: lateToken, user: late, meta: META }), "LIMIT_REACHED");
  });
});

describe("support access (MODULES A AC5, PERMISSIONS §6)", () => {
  async function staffUser() {
    const u = await createUser("Support Agent");
    await platformClient().platformAdmin.create({ data: { userId: u.id, role: "support" } });
    return u;
  }

  it("needs the owner's approval, is read-only without sensitive data, audited, and ends on revoke", async () => {
    const t = await createTenant();
    const hr = await addMember(t, ["hr_officer"]);
    const agent = await staffUser();
    const grantId = await requestSupportAccess({
      tenantId: t.tenantId,
      platformUserId: agent.id,
      reason: "Ticket 42",
      hours: 4,
      appUrl: APP_URL,
    });
    expect(grantId).toBeTruthy();
    const mail = await outboxFor(t.tenantId, "email.send");
    expect(mail.some((e) => (e.payload as { template: string }).template === "support_access_requested")).toBe(true);

    // Not approved yet: no membership, so the tenant doesn't exist for the agent.
    const before = await resolveTenantContext(db(), {
      userId: agent.id,
      session: { id: uuidv7(), createdAt: new Date() },
      slug: t.slug,
      ...META,
    });
    expect(before.kind).toBe("not_found");

    // Only an owner decides.
    await expectCode(
      decideSupportGrant(db(), await contextFor(hr.userId, t.slug), {
        grantId: grantId!,
        approve: true,
        includeSensitive: false,
      }),
      "FORBIDDEN",
      "errors.support.ownerOnly",
    );
    const owner = await ownerContext(t);
    await decideSupportGrant(db(), owner, { grantId: grantId!, approve: true, includeSensitive: false });
    expect((await listSupportGrants(db(), owner))[0]).toMatchObject({ status: "approved", includeSensitive: false });

    const r = await resolveTenantContext(db(), {
      userId: agent.id,
      session: { id: uuidv7(), createdAt: new Date() },
      slug: t.slug,
      ...META,
      path: `/${t.slug}/members`,
    });
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    const support = r.ctx;
    expect(support.isSupportGrant).toBe(true);
    expect(allows(support, "user.view")).toBe(true);
    expect(allows(support, "user.manage")).toBe(false);
    expect(allows(support, "role.manage")).toBe(false);
    // Sensitive groups stay closed without the owner's opt-in.
    expect(allows(support, "audit.view")).toBe(false);
    expect(() => requirePermission(support, "user.invite")).toThrowError(/FORBIDDEN/);

    const audited = await auditRows(t.tenantId, t.owner.id, "support.view");
    expect(audited).toHaveLength(1);
    expect(audited[0]).toMatchObject({ actorType: "support", actorUserId: agent.id });
    expect(audited[0]!.changes).toEqual({ path: `/${t.slug}/members` });

    await revokeSupportGrant(db(), owner, grantId!);
    const after = await resolveTenantContext(db(), {
      userId: agent.id,
      session: { id: uuidv7(), createdAt: new Date() },
      slug: t.slug,
      ...META,
    });
    expect(after.kind).toBe("forbidden");
  });

  it("includes sensitive data only when the owner opts in, and expires on time", async () => {
    const t = await createTenant();
    const agent = await staffUser();
    const grantId = (await requestSupportAccess({
      tenantId: t.tenantId,
      platformUserId: agent.id,
      reason: "Audit question",
      hours: 1,
      appUrl: APP_URL,
    }))!;
    await decideSupportGrant(db(), await ownerContext(t), { grantId, approve: true, includeSensitive: true });
    const ctx = await contextFor(agent.id, t.slug);
    expect(allows(ctx, "audit.view")).toBe(true);
    expect(allows(ctx, "user.manage")).toBe(false);

    const later = new Date(Date.now() + 2 * 3_600_000);
    const expired = await resolveTenantContext(db(), {
      userId: agent.id,
      session: { id: uuidv7(), createdAt: new Date() },
      slug: t.slug,
      ...META,
      now: () => later,
    });
    expect(expired).toEqual({ kind: "forbidden", reason: "expired" });
  });

  it("can't be decided across tenants", async () => {
    const a = await createTenant();
    const b = await createTenant();
    const agent = await staffUser();
    const grantId = (await requestSupportAccess({
      tenantId: b.tenantId,
      platformUserId: agent.id,
      reason: "Ticket 7",
      hours: 1,
      appUrl: APP_URL,
    }))!;
    await expectCode(
      decideSupportGrant(db(), await ownerContext(a), { grantId, approve: true, includeSensitive: true }),
      "NOT_FOUND",
    );
    expect(await listSupportGrants(db(), await ownerContext(a))).toEqual([]);
  });
});

describe("billing actions and the test checkout", () => {
  it("subscribes through the hosted test page, only for the user who started it", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    await expectCode(
      startSubscribe(db(), owner, { planVersionId: planVersion.professional!, interval: "monthly" }, APP_URL, "en"),
      "BUSINESS_RULE",
      "errors.billing.profileRequired",
    );
    await saveBillingProfile(db(), owner, PROFILE);
    const { redirectUrl } = await startSubscribe(
      db(),
      owner,
      { planVersionId: planVersion.professional!, interval: "monthly" },
      APP_URL,
      "en",
    );
    const ref = new URL(redirectUrl).pathname.split("/").at(-1)!;
    expect(ref).toMatch(/^tc_/);

    const stranger = await createUser();
    await expectCode(openTestCheckout(ref, stranger.id), "NOT_FOUND");
    await expectCode(completeTestCheckout(ref, "success", stranger.id), "NOT_FOUND");
    expect((await openTestCheckout(ref, t.owner.id)).open).toBe(true);

    await completeTestCheckout(ref, "success", t.owner.id);
    const overview = await billingOverview(db(), await ownerContext(t));
    expect(overview).toMatchObject({ status: "active", planCode: "professional", interval: "monthly", testMode: true });
    expect(overview.card).toMatchObject({ last4: "1111" });
    expect((await openTestCheckout(ref, t.owner.id)).open).toBe(false);
    await expectCode(
      completeTestCheckout(ref, "success", t.owner.id),
      "BUSINESS_RULE",
      "errors.billing.checkoutClosed",
    );
  });

  it("refuses webhooks with a bad signature or for another provider", async () => {
    expect(
      await receivePaymentWebhook(
        "test",
        JSON.stringify({ id: "x", type: "checkout.failed" }),
        new Headers({ "x-dmhr-test-signature": "t=1,v1=00" }),
      ),
    ).toBe(400);
    expect(await receivePaymentWebhook("stripe", "{}", new Headers())).toBe(404);
  });

  it("needs tenant.billing.manage, and keeps invoices to their tenant", async () => {
    const a = await createTenant();
    const b = await createTenant();
    const hr = await addMember(a, ["hr_officer"]);
    await expectCode(billingOverview(db(), await contextFor(hr.userId, a.slug)), "FORBIDDEN");
    // An invoice of B, looked up from A.
    const inv = await platformClient().invoice.create({
      data: {
        tenantId: b.tenantId,
        kind: "invoice",
        status: "draft",
        reason: "renewal",
        number: `T-${uuidv7().slice(-8)}`,
        periodStart: new Date(),
        periodEnd: new Date(),
        subtotal: "0",
        vatRate: "15.00",
        vatAmount: "0",
        total: "0",
        seller: {},
        buyer: {},
      },
      select: { id: true },
    });
    await expectCode(invoiceXml(db(), await ownerContext(a), inv.id), "NOT_FOUND");
  });
});

describe("cancelled workspace (Q12)", () => {
  it("leaves owners billing and export only, and shuts out other members", async () => {
    const t = await createTenant();
    const hr = await addMember(t, ["hr_officer"]);
    await billingService().cancelNow(t.tenantId, "Customer asked", { userId: t.owner.id });
    const owner = await ownerContext(t);
    expect(owner.restricted).toBe(true);
    expect(owner.tenantStatus).toBe("cancelled");
    expect(() => requirePermission(owner, "user.view")).toThrowError(/TENANT_SUSPENDED/);
    expect((await billingOverview(db(), owner)).status).toBe("cancelled");
    expect(exportableDatasets(owner)).toEqual(["members", "invoices", "audit_log"]);
    const file = await exportDataset(db(), owner, "members", "en");
    expect(file.body.subarray(0, 2).toString()).toBe("PK");

    const r = await resolveTenantContext(db(), {
      userId: hr.userId,
      session: { id: uuidv7(), createdAt: new Date() },
      slug: t.slug,
      ...META,
    });
    expect(r).toEqual({ kind: "forbidden", reason: "cancelled" });
  });
});

describe("export", () => {
  it("offers only what the member may read, keeps to the tenant, and is audited", async () => {
    const a = await createTenant();
    const b = await createTenant();
    await addMember(b, ["employee"], { name: "Other Tenant Person" });
    const owner = await ownerContext(a);
    const file = await exportDataset(db(), owner, "members", "ar");
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.body as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect(ws.views[0]?.rightToLeft).toBe(true);
    expect(ws.rowCount).toBe(2); // header + the owner
    expect(JSON.stringify(ws.getSheetValues())).not.toContain("Other Tenant Person");
    const audit = await auditRows(a.tenantId, a.owner.id, "data.export");
    expect(audit).toHaveLength(1);

    // An auditor (audit view without tenant.data.export) can't export at all.
    const auditor = await addMember(a, ["auditor"], { includeSensitive: true });
    await expectCode(exportDataset(db(), await contextFor(auditor.userId, a.slug), "audit_log", "en"), "FORBIDDEN");
  });
});

describe("platform console", () => {
  function staffCtx(userId: string, role: PlatformContext["role"]): PlatformContext {
    return { userId, name: "Staff", role, ip: null, userAgent: null, requestId: null, now: () => new Date() };
  }

  it("checks the staff role's permission on every call", async () => {
    const u = await createUser("Support Staff");
    const support = staffCtx(u.id, "support");
    await expectCode(
      Promise.resolve().then(() => consoleDal.plans(support)),
      "FORBIDDEN",
    );
    await expectCode(
      Promise.resolve().then(() => consoleDal.staff(support)),
      "FORBIDDEN",
    );
    await expectCode(
      Promise.resolve().then(() => consoleDal.suspendTenant(support, { tenantId: uuidv7(), reason: "Testing" })),
      "FORBIDDEN",
    );
    await expect(consoleDal.tenants(support, { page: 1 })).resolves.toMatchObject({ pageSize: 25 });
  });

  it("creates a trialing tenant whose owner joins through the invitation", async () => {
    const admin = await createUser("Super Admin");
    const ctx = staffCtx(admin.id, "super_admin");
    const owner = await createUser("New Owner");
    const slug = `p-${uuidv7().slice(-8)}`;
    const { tenantId } = await consoleDal.createTenant(db(), ctx, {
      name: "Platform Made",
      slug,
      ownerEmail: owner.email,
      reason: "Sales deal",
    });
    const events = await outboxFor(tenantId, "email.send");
    const payload = events.at(-1)!.payload as { template: string; params: { link: string; inviterName: string } };
    expect(payload.template).toBe("invitation");
    expect(payload.params.inviterName).toBe("Dm HR");
    const token = payload.params.link.split("/invite/")[1]!;
    const stored = await platformClient().invitation.findFirstOrThrow({ where: { tenantId } });
    expect(stored.invitedByMembershipId).toBeNull();
    expect(stored.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));

    await acceptInvitation(db(), { token, user: owner, meta: META });
    const ctxOwner = await contextFor(owner.id, slug);
    expect(ctxOwner.isOwner).toBe(true);
    expect(ctxOwner.tenantStatus).toBe("trialing");
    const [audit] = await auditRows(tenantId, owner.id, "tenant.create");
    expect(audit?.actorType).toBe("platform");
    const platformAudit = await platformClient().platformAuditLog.findFirst({
      where: { targetTenantId: tenantId, action: "tenant.create" },
    });
    expect(platformAudit?.actorUserId).toBe(admin.id);
  });

  it("keeps at least one active super admin", async () => {
    const a = await createUser("Only Super");
    const ctx = staffCtx(a.id, "super_admin");
    // Every other super admin off, so this one is the last.
    await platformClient().platformAdmin.updateMany({ where: { role: "super_admin" }, data: { active: false } });
    await platformClient().platformAdmin.create({ data: { userId: a.id, role: "super_admin" } });
    await expectCode(
      consoleDal.updateStaff(ctx, { userId: a.id, role: "support", active: true }),
      "BUSINESS_RULE",
      "errors.platform.lastSuperAdmin",
    );
  });
});
