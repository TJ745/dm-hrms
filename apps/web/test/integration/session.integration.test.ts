// TESTING.md §4 "Session": a deactivated membership or revoked session is rejected on the next
// request; outsiders can't tell whether a tenant exists; a suspended tenant gets billing only.
import { uuidv7, withTenant } from "@dmhr/database";
import { afterAll, describe, expect, it } from "vitest";
import { requirePermission, resolveTenantContext } from "@/server/context";
import { activatePendingTenants, createWorkspace, listMyWorkspaces } from "@/server/dal/tenants";
import { deactivateMember, revokeMemberSessions } from "@/server/dal/members";
import {
  addMember,
  closeClients,
  contextFor,
  createTenant,
  createUser,
  db,
  expectCode,
  ownerContext,
  platformClient,
  uniq,
} from "./fixtures";

afterAll(closeClients);

const META = { ip: null, userAgent: null, requestId: null };
const resolve = (userId: string, slug: string, createdAt = new Date()) =>
  resolveTenantContext(db(), { userId, slug, session: { id: uuidv7(), createdAt }, ...META });

describe("tenant resolution", () => {
  it("resolves a member's tenant from the slug, with the owner's full access", async () => {
    const t = await createTenant();
    const ctx = await ownerContext(t);
    expect(ctx.tenantId).toBe(t.tenantId);
    expect(ctx.isOwner).toBe(true);
    expect(ctx.tenantStatus).toBe("trialing");
    expect(ctx.trialEndsAt!.getTime() - Date.now()).toBeGreaterThan(13 * 86_400_000);
  });

  it("answers the same for a tenant that doesn't exist and one the user isn't in", async () => {
    const t = await createTenant();
    const outsider = await createUser();
    expect(await resolve(outsider.id, t.slug)).toEqual({ kind: "not_found" });
    expect(await resolve(outsider.id, uniq("nope"))).toEqual({ kind: "not_found" });
  });

  it("records the first access of each session once (tenant access history)", async () => {
    const t = await createTenant();
    const session = { id: uuidv7(), createdAt: new Date() };
    await contextFor(t.owner.id, t.slug, session);
    await contextFor(t.owner.id, t.slug, session);
    const events = await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
      tx.tenantAccessEvent.count({ where: { tenantId: t.tenantId, sessionId: session.id } }),
    );
    expect(events).toBe(1);
  });

  it("refuses sessions past the 30-day absolute limit", async () => {
    const t = await createTenant();
    const old = new Date(Date.now() - 31 * 86_400_000);
    expect(await resolve(t.owner.id, t.slug, old)).toEqual({ kind: "forbidden", reason: "session_revoked" });
  });
});

describe("deactivation and revocation (PERMISSIONS §7.4)", () => {
  it("a deactivated member is refused on the next request", async () => {
    const t = await createTenant();
    const m = await addMember(t, ["hr_officer"]);
    const before = await contextFor(m.userId, t.slug);
    expect(before.membershipId).toBe(m.membershipId);

    await deactivateMember(db(), await ownerContext(t), m.membershipId);
    expect(await resolve(m.userId, t.slug)).toEqual({ kind: "forbidden", reason: "deactivated" });

    const revoked = await platformClient().outboxEvent.findFirst({
      where: { tenantId: t.tenantId, type: "session.revoked" },
    });
    expect(revoked?.payload).toEqual({ userId: m.userId, tenantId: t.tenantId });
  });

  it("revoking a member's sessions closes this tenant to sessions created before, not after", async () => {
    const t = await createTenant();
    const other = await createTenant();
    const m = await addMember(t, ["employee"]);
    // The same user also belongs to another tenant: revocation here must not touch it.
    await withTenant(db(), { tenantId: other.tenantId, userId: other.owner.id }, (tx) =>
      tx.tenantMembership.create({ data: { tenantId: other.tenantId, userId: m.userId, status: "active" } }),
    );
    const sessionStart = new Date(Date.now() - 60_000);

    await revokeMemberSessions(db(), await ownerContext(t), m.membershipId);
    expect(await resolve(m.userId, t.slug, sessionStart)).toEqual({ kind: "forbidden", reason: "session_revoked" });
    expect((await resolve(m.userId, other.slug, sessionStart)).kind).toBe("ok");
    expect((await resolve(m.userId, t.slug, new Date(Date.now() + 1000))).kind).toBe("ok");
  });
});

describe("tenant status (PRD §3.3)", () => {
  it("a suspended tenant refuses members and restricts owners to billing and export", async () => {
    const t = await createTenant();
    const m = await addMember(t, ["hr_admin"]);
    // Suspension is a platform action (Phase 6); the test sets the status directly.
    await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
      tx.tenant.update({ where: { id: t.tenantId }, data: { status: "suspended" } }),
    );
    expect(await resolve(m.userId, t.slug)).toEqual({ kind: "forbidden", reason: "suspended" });
    const owner = await ownerContext(t);
    expect(owner.restricted).toBe(true);
    expect(() => requirePermission(owner, "user.manage")).toThrow();
    expect(() => requirePermission(owner, "tenant.billing.manage")).not.toThrow();
  });

  it("a workspace created at signup waits for email verification, then starts its trial", async () => {
    const user = await db().user.create({
      data: { name: "New Owner", email: `${uniq("signup")}@example.com`, emailVerified: false },
    });
    const slug = uniq("s");
    await createWorkspace(db(), { userId: user.id, name: "Pending Co", slug, verified: false, meta: META });
    expect(await resolve(user.id, slug)).toEqual({ kind: "forbidden", reason: "pending" });
    expect(await listMyWorkspaces(db(), user.id)).toEqual([]);

    await activatePendingTenants(db(), user.id);
    const r = await resolve(user.id, slug);
    expect(r.kind).toBe("ok");
    expect(await listMyWorkspaces(db(), user.id)).toEqual([{ slug, name: "Pending Co", status: "trialing" }]);
  });

  it("refuses a slug that is already taken", async () => {
    const t = await createTenant();
    const user = await createUser();
    await expectCode(
      createWorkspace(db(), { userId: user.id, name: "Copycat", slug: t.slug, verified: true, meta: META }),
      "VALIDATION",
    );
  });
});
