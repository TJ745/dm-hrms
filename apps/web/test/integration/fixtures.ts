// Test factories (TESTING.md §11): each test builds its own tenants and members, so suites
// never depend on each other's data and need no cleanup.
import { randomBytes } from "node:crypto";
import { type DbClient, createClient, uuidv7, withTenant } from "@dmhr/database";
import type { RoleTemplateCode } from "@dmhr/permissions";
import type { Step } from "@dmhr/workflows";
import { expect } from "vitest";
import { type TenantContext, resolveTenantContext } from "@/server/context";
import { createWorkspace } from "@/server/dal/tenants";
import { DomainError } from "@/server/result";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set: run these suites through \`pnpm test:integration\`.`);
  return v;
}

let app: DbClient | undefined;
let platform: DbClient | undefined;

/** The dmhr_app client (RLS on), as the web app uses it. */
export function db(): DbClient {
  app ??= createClient({ connectionString: need("DATABASE_URL_APP"), max: 5, applicationName: "dmhr-web-test" });
  return app;
}

/** The dmhr_platform client, for reading what the app itself may not (the outbox). */
export function platformClient(): DbClient {
  platform ??= createClient({
    connectionString: need("DATABASE_URL_PLATFORM"),
    max: 2,
    applicationName: "dmhr-web-test-platform",
  });
  return platform;
}

export async function closeClients() {
  await Promise.all([app?.$disconnect(), platform?.$disconnect()]);
}

const META = { ip: "203.0.113.10", userAgent: "vitest", requestId: null };

export function uniq(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString("hex")}`;
}

/** A verified user, created directly (BetterAuth's own flows are tested in @dmhr/auth). */
export async function createUser(name = "Test User"): Promise<{ id: string; email: string }> {
  const email = `${uniq("user")}@example.com`;
  const user = await db().user.create({
    data: { name, email, emailVerified: true },
    select: { id: true, email: true },
  });
  return user;
}

export type TestTenant = {
  tenantId: string;
  slug: string;
  owner: { id: string; email: string };
  roles: Record<RoleTemplateCode, string>;
};

/** A trialing tenant with the default roles and an account owner. */
export async function createTenant(): Promise<TestTenant> {
  const owner = await createUser("Owner");
  const slug = uniq("t");
  const { tenantId } = await createWorkspace(db(), {
    userId: owner.id,
    name: `Tenant ${slug}`,
    slug,
    verified: true,
    meta: META,
  });
  const roles = await withTenant(db(), { tenantId, userId: owner.id }, (tx) =>
    tx.role.findMany({ where: { tenantId }, select: { id: true, templateCode: true } }),
  );
  return {
    tenantId,
    slug,
    owner,
    roles: Object.fromEntries(roles.map((r) => [r.templateCode, r.id])) as Record<RoleTemplateCode, string>,
  };
}

/** Adds an active member holding the given template roles at tenant scope. */
export async function addMember(
  tenant: TestTenant,
  roles: RoleTemplateCode[],
  opts: { includeSensitive?: boolean; name?: string } = {},
): Promise<{ userId: string; email: string; membershipId: string }> {
  const user = await createUser(opts.name ?? "Member");
  const membershipId = uuidv7();
  await withTenant(db(), { tenantId: tenant.tenantId, userId: tenant.owner.id }, async (tx) => {
    await tx.tenantMembership.create({
      data: { id: membershipId, tenantId: tenant.tenantId, userId: user.id, status: "active" },
    });
    for (const code of roles) {
      await tx.membershipRole.create({
        data: {
          tenantId: tenant.tenantId,
          membershipId,
          roleId: tenant.roles[code],
          scopeType: "tenant",
          includeSensitive: opts.includeSensitive ?? false,
        },
      });
    }
  });
  return { userId: user.id, email: user.email, membershipId };
}

/** A fresh session's tenant context, resolved exactly as a request would be. */
export async function contextFor(
  userId: string,
  slug: string,
  session: { id: string; createdAt: Date } = { id: uuidv7(), createdAt: new Date() },
): Promise<TenantContext> {
  const r = await resolveTenantContext(db(), { userId, session, slug, ...META });
  if (r.kind !== "ok")
    throw new Error(`expected a context, got ${r.kind}${r.kind === "forbidden" ? `:${r.reason}` : ""}`);
  return r.ctx;
}

export async function ownerContext(t: TestTenant): Promise<TenantContext> {
  return contextFor(t.owner.id, t.slug);
}

/** Asserts that a DAL call fails with this error code. */
export async function expectCode(promise: Promise<unknown>, code: DomainError["code"], messageKey?: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, `expected ${code}, but the call succeeded`).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
  if (messageKey) expect((error as DomainError).messageKey).toBe(messageKey);
}

/** Outbox rows for a tenant (or identity events with none), read through the platform role. */
export async function outboxFor(tenantId: string | null, type?: string) {
  return platformClient().outboxEvent.findMany({
    where: { tenantId, ...(type ? { type } : {}) },
    orderBy: { createdAt: "asc" },
  });
}

export const APP_URL = "http://localhost:3000";

/**
 * A workflow subject for tests. Real subjects (leave, payroll, loans…) register themselves
 * with their modules; the engine only needs a type and an ID.
 */
export const TEST_SUBJECT = "test_subject";

export async function publishDefinition(
  ctx: TenantContext,
  steps: Step[] | unknown[],
  opts: { priority?: number; condition?: unknown; subjectType?: string } = {},
) {
  const { saveWorkflowDefinition } = await import("@/server/dal/workflow");
  return saveWorkflowDefinition(db(), ctx, {
    subjectType: opts.subjectType ?? TEST_SUBJECT,
    nameAr: "موافقة تجريبية",
    nameEn: "Test approval",
    priority: opts.priority ?? 0,
    condition: (opts.condition ?? null) as never,
    steps: steps as never,
  });
}

/** Submits a test subject as the context's member. */
export async function submit(ctx: TenantContext, attrs: Record<string, string | number | boolean | null> = {}) {
  const { startWorkflow } = await import("@/server/dal/workflow");
  const { inTenant } = await import("@/server/context");
  return inTenant(db(), ctx, (tx) => startWorkflow(tx, ctx, { subjectType: TEST_SUBJECT, subjectId: uuidv7(), attrs }));
}

/** Open tasks of an instance (via the requester's or owner's tenant context). */
export async function openTasks(ctx: TenantContext, instanceId: string) {
  return withTenant(db(), { tenantId: ctx.tenantId, userId: ctx.userId }, (tx) =>
    tx.workflowTask.findMany({
      where: { tenantId: ctx.tenantId, instanceId, status: "open" },
      orderBy: { assigneeMembershipId: "asc" },
    }),
  );
}
