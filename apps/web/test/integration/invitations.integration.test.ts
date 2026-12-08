// Invitations (MODULES D): by email, hashed single-use tokens, roles granted on acceptance.
import { createHash } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  inviteMember,
  listOpenInvitations,
  previewInvitation,
  resendInvitation,
  revokeInvitation,
} from "@/server/dal/members";
import {
  closeClients,
  contextFor,
  createTenant,
  createUser,
  db,
  expectCode,
  outboxFor,
  ownerContext,
  platformClient,
  APP_URL,
} from "./fixtures";

afterAll(closeClients);
const META = { ip: "203.0.113.20", userAgent: "vitest", requestId: null };

/** The token is only ever in the emailed link: read it back from the outbox, as the worker would. */
async function lastInvitationToken(tenantId: string): Promise<string> {
  const events = await outboxFor(tenantId, "email.send");
  const payload = events.at(-1)!.payload as { template: string; params: { link: string } };
  expect(payload.template).toBe("invitation");
  return payload.params.link.split("/invite/")[1]!;
}

describe("invitations", () => {
  it("stores only the token's hash, and the invitee joins with the granted role", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const invitee = await createUser("Invitee");
    const { invitationId } = await inviteMember(
      db(),
      owner,
      {
        email: invitee.email,
        roleGrants: [{ roleId: t.roles.hr_officer, scope: { type: "tenant" }, includeSensitive: false }],
      },
      APP_URL,
    );

    const token = await lastInvitationToken(t.tenantId);
    const stored = await platformClient().invitation.findUniqueOrThrow({ where: { id: invitationId } });
    expect(stored.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(JSON.stringify(stored)).not.toContain(token);

    const preview = await previewInvitation(db(), { token, userId: invitee.id, ip: META.ip });
    expect(preview).toMatchObject({ email: invitee.email, status: "open" });

    const { slug } = await acceptInvitation(db(), { token, user: invitee, meta: META });
    expect(slug).toBe(t.slug);
    const ctx = await contextFor(invitee.id, t.slug);
    expect(ctx.access.grants).toHaveLength(1);
    expect(await listOpenInvitations(db(), owner)).toEqual([]);

    // Single use.
    await expectCode(
      acceptInvitation(db(), { token, user: invitee, meta: META }),
      "NOT_FOUND",
      "errors.invitations.invalid",
    );
  });

  it("is refused for a different account", async () => {
    const t = await createTenant();
    const invitee = await createUser();
    const someoneElse = await createUser();
    await inviteMember(
      db(),
      await ownerContext(t),
      {
        email: invitee.email,
        roleGrants: [{ roleId: t.roles.employee, scope: { type: "tenant" }, includeSensitive: false }],
      },
      APP_URL,
    );
    const token = await lastInvitationToken(t.tenantId);
    await expectCode(
      acceptInvitation(db(), { token, user: someoneElse, meta: META }),
      "FORBIDDEN",
      "errors.invitations.wrongAccount",
    );
  });

  it("revoked, expired and replaced links all look invalid", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const invitee = await createUser();
    const { invitationId } = await inviteMember(
      db(),
      owner,
      {
        email: invitee.email,
        roleGrants: [{ roleId: t.roles.employee, scope: { type: "tenant" }, includeSensitive: false }],
      },
      APP_URL,
    );
    const first = await lastInvitationToken(t.tenantId);

    await resendInvitation(db(), owner, invitationId, APP_URL);
    const second = await lastInvitationToken(t.tenantId);
    expect(second).not.toBe(first);
    expect(await previewInvitation(db(), { token: first, userId: invitee.id, ip: META.ip })).toBeNull();

    await expectCode(
      acceptInvitation(db(), { token: second, user: invitee, meta: META, now: new Date(Date.now() + 8 * 86_400_000) }),
      "NOT_FOUND",
      "errors.invitations.invalid",
    );
    await revokeInvitation(db(), owner, invitationId);
    expect((await previewInvitation(db(), { token: second, userId: invitee.id, ip: META.ip }))?.status).toBe("invalid");
    await expectCode(acceptInvitation(db(), { token: second, user: invitee, meta: META }), "NOT_FOUND");
  });

  it("can't invite someone who is already a member, or twice", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const grant = [{ roleId: t.roles.employee, scope: { type: "tenant" as const }, includeSensitive: false }];
    await expectCode(
      inviteMember(db(), owner, { email: t.owner.email, roleGrants: grant }, APP_URL),
      "BUSINESS_RULE",
      "errors.members.alreadyMember",
    );
    await inviteMember(db(), owner, { email: "twice@example.com", roleGrants: grant }, APP_URL);
    await expectCode(
      inviteMember(db(), owner, { email: "twice@example.com", roleGrants: grant }, APP_URL),
      "BUSINESS_RULE",
      "errors.members.alreadyInvited",
    );
  });

  it("re-checks the grants at acceptance: an inviter who lost the right can't hand it out", async () => {
    const t = await createTenant();
    const owner = await ownerContext(t);
    const { addMember } = await import("./fixtures");
    const hr = await addMember(t, ["hr_admin"]);
    const hrCtx = await contextFor(hr.userId, t.slug);
    const invitee = await createUser();
    await inviteMember(
      db(),
      hrCtx,
      {
        email: invitee.email,
        roleGrants: [{ roleId: t.roles.hr_officer, scope: { type: "tenant" }, includeSensitive: false }],
      },
      APP_URL,
    );
    const token = await lastInvitationToken(t.tenantId);
    const { deactivateMember } = await import("@/server/dal/members");
    await deactivateMember(db(), owner, hr.membershipId);
    await expectCode(
      acceptInvitation(db(), { token, user: invitee, meta: META }),
      "NOT_FOUND",
      "errors.invitations.invalid",
    );
  });
});
