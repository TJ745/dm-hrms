import "server-only";
import type { DbClient, Prisma, Tx } from "@dmhr/database";
import {
  type AnnouncementAudience,
  type AnnouncementCreateInput,
  type AnnouncementUpdateInput,
  type AudienceMember,
  announcementAudience,
  audienceOf,
  matchesAudience,
} from "@dmhr/validation";
import { audit, diff } from "../../audit";
import { type TenantContext, inTenant, requireFeature, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { may, positionsOf, todayOf } from "../employees/access";
import { branchTarget, companyTarget, departmentPath, departmentTarget } from "../organization/scope";

/**
 * Announcements (MODULES M). HR (`announcement.manage`) writes one in both languages for the
 * whole workspace, companies, branches, departments (with their sub-departments) or roles, with
 * a publish time, an optional expiry and, when it matters, a request to acknowledge it. Members
 * see the ones meant for them while they are live; the worker notifies the audience once the
 * publish time comes. A manager whose scope is part of the organization reaches only that part:
 * the whole workspace and roles need a workspace-wide grant.
 */

export type AnnouncementRow = {
  id: string;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  audience: AnnouncementAudience;
  publishAt: Date;
  expiresAt: Date | null;
  requiresAck: boolean;
  notifiedAt: Date | null;
  version: number;
};

type Stored = Prisma.AnnouncementGetPayload<object>;

const audienceFrom = (value: unknown): AnnouncementAudience => {
  const parsed = announcementAudience.safeParse(value);
  // A stored audience that no longer parses reaches nobody.
  return parsed.success ? parsed.data : { kind: "role", ids: [] };
};

const row = (a: Stored): AnnouncementRow => ({
  id: a.id,
  titleAr: a.titleAr,
  titleEn: a.titleEn,
  bodyAr: a.bodyAr,
  bodyEn: a.bodyEn,
  audience: audienceFrom(a.audience),
  publishAt: a.publishAt,
  expiresAt: a.expiresAt,
  requiresAck: a.requiresAck,
  notifiedAt: a.notifiedAt,
  version: a.version,
});

// --- Who sees what -------------------------------------------------------------------------------

/** The member as an audience sees them: their active roles and their employee's position today. */
async function audienceMember(tx: Tx, ctx: TenantContext): Promise<AudienceMember> {
  const roles = await tx.membershipRole.findMany({
    where: { membershipId: ctx.membershipId, role: { tenantId: ctx.tenantId, active: true } },
    select: { roleId: true },
  });
  let position: AudienceMember["position"] = null;
  if (ctx.employeeId) {
    const employee = await tx.employee.findFirst({
      where: { tenantId: ctx.tenantId, id: ctx.employeeId, deletedAt: null, status: { not: "exited" } },
      select: { id: true },
    });
    const p = employee
      ? (await positionsOf(tx, ctx.tenantId, [employee.id], todayOf(ctx))).get(employee.id)
      : undefined;
    if (p)
      position = {
        companyId: p.companyId,
        branchId: p.branchId,
        departmentPath: await departmentPath(tx, ctx.tenantId, p.departmentId),
      };
  }
  return { roleIds: roles.map((r) => r.roleId), position };
}

const liveWhere = (ctx: TenantContext): Prisma.AnnouncementWhereInput => ({
  tenantId: ctx.tenantId,
  deletedAt: null,
  publishAt: { lte: ctx.now() },
  OR: [{ expiresAt: null }, { expiresAt: { gt: ctx.now() } }],
});

export type MyAnnouncement = AnnouncementRow & { acked: boolean };

/** Live announcements meant for the member, newest first. */
export async function myAnnouncements(db: DbClient, ctx: TenantContext, limit = 50): Promise<MyAnnouncement[]> {
  requireFeature(ctx, "engagement");
  return inTenant(db, ctx, async (tx) => {
    const member = await audienceMember(tx, ctx);
    const rows = await tx.announcement.findMany({ where: liveWhere(ctx), orderBy: { publishAt: "desc" }, take: 200 });
    const mine = rows
      .map(row)
      .filter((a) => matchesAudience(a.audience, member))
      .slice(0, limit);
    const acks = await tx.announcementAck.findMany({
      where: { tenantId: ctx.tenantId, membershipId: ctx.membershipId, announcementId: { in: mine.map((a) => a.id) } },
      select: { announcementId: true },
    });
    const acked = new Set(acks.map((a) => a.announcementId));
    return mine.map((a) => ({ ...a, acked: acked.has(a.id) }));
  });
}

/** The member acknowledges an announcement meant for them that asks for it (repeating is harmless). */
export async function acknowledgeAnnouncement(db: DbClient, ctx: TenantContext, announcementId: string): Promise<void> {
  requireFeature(ctx, "engagement");
  await inTenant(db, ctx, async (tx) => {
    const a = await tx.announcement.findFirst({ where: { ...liveWhere(ctx), id: announcementId } });
    if (!a || !matchesAudience(audienceFrom(a.audience), await audienceMember(tx, ctx)))
      throw new DomainError("NOT_FOUND");
    if (!a.requiresAck) throw new DomainError("BUSINESS_RULE", "errors.announcements.noAck");
    const created = await tx.announcementAck.createMany({
      data: [{ tenantId: ctx.tenantId, announcementId: a.id, membershipId: ctx.membershipId }],
      skipDuplicates: true,
    });
    if (created.count > 0)
      await audit(tx, ctx, { action: "announcement.acknowledge", entityType: "announcement", entityId: a.id });
  });
}

// --- Managing ------------------------------------------------------------------------------------

/**
 * Whether the member's `announcement.manage` reaches the whole audience. IDs that aren't this
 * tenant's are refused as invalid.
 */
async function audienceInReach(tx: Tx, ctx: TenantContext, audience: AnnouncementAudience): Promise<boolean> {
  const workspace = may(ctx, "announcement.manage", {});
  switch (audience.kind) {
    case "tenant":
      return workspace;
    case "role": {
      const n = await tx.role.count({ where: { tenantId: ctx.tenantId, id: { in: audience.ids } } });
      if (n !== audience.ids.length) throw invalidAudience();
      return workspace;
    }
    case "company": {
      const n = await tx.company.count({ where: { tenantId: ctx.tenantId, id: { in: audience.ids } } });
      if (n !== audience.ids.length) throw invalidAudience();
      return audience.ids.every((id) => may(ctx, "announcement.manage", companyTarget(id)));
    }
    case "branch": {
      const rows = await tx.branch.findMany({
        where: { tenantId: ctx.tenantId, id: { in: audience.ids } },
        select: { id: true, companyId: true },
      });
      if (rows.length !== audience.ids.length) throw invalidAudience();
      return rows.every((b) => may(ctx, "announcement.manage", branchTarget(b)));
    }
    case "department": {
      const rows = await tx.department.findMany({
        where: { tenantId: ctx.tenantId, id: { in: audience.ids } },
        select: { id: true, companyId: true },
      });
      if (rows.length !== audience.ids.length) throw invalidAudience();
      for (const d of rows)
        if (!may(ctx, "announcement.manage", await departmentTarget(tx, ctx.tenantId, d))) return false;
      return true;
    }
  }
}

const invalidAudience = () =>
  new DomainError("VALIDATION", undefined, undefined, { audienceIds: ["errors.validation.audience"] });

export type ManagedAnnouncement = AnnouncementRow & { ackCount: number };

/** Announcements whose audience the manager reaches, newest first (deleted ones aren't listed). */
export async function listAnnouncements(db: DbClient, ctx: TenantContext): Promise<ManagedAnnouncement[]> {
  requirePermission(ctx, "announcement.manage");
  return inTenant(db, ctx, async (tx) => {
    const rows = await tx.announcement.findMany({
      where: { tenantId: ctx.tenantId, deletedAt: null },
      orderBy: { publishAt: "desc" },
      take: 200,
      include: { _count: { select: { acks: true } } },
    });
    const out: ManagedAnnouncement[] = [];
    for (const a of rows) {
      const r = row(a);
      if (await audienceInReach(tx, ctx, r.audience).catch(() => false)) out.push({ ...r, ackCount: a._count.acks });
    }
    return out;
  });
}

async function managed(tx: Tx, ctx: TenantContext, announcementId: string, lock = false): Promise<Stored> {
  requirePermission(ctx, "announcement.manage");
  if (lock)
    await tx.$queryRaw`SELECT id FROM announcement WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${announcementId}::uuid FOR UPDATE`;
  const a = await tx.announcement.findFirst({ where: { tenantId: ctx.tenantId, id: announcementId, deletedAt: null } });
  if (!a || !(await audienceInReach(tx, ctx, audienceFrom(a.audience)).catch(() => false)))
    throw new DomainError("NOT_FOUND");
  return a;
}

export type AnnouncementDetail = ManagedAnnouncement & {
  acks: { name: string; ackedAt: Date }[];
};

/** One announcement for its manager, with who acknowledged it. */
export async function getAnnouncement(
  db: DbClient,
  ctx: TenantContext,
  announcementId: string,
): Promise<AnnouncementDetail> {
  return inTenant(db, ctx, async (tx) => {
    const a = await managed(tx, ctx, announcementId);
    const acks = await tx.announcementAck.findMany({
      where: { tenantId: ctx.tenantId, announcementId: a.id },
      orderBy: { ackedAt: "asc" },
      take: 1000,
      select: { ackedAt: true, membership: { select: { user: { select: { name: true } } } } },
    });
    return {
      ...row(a),
      ackCount: acks.length,
      acks: acks.map((k) => ({ name: k.membership.user.name, ackedAt: k.ackedAt })),
    };
  });
}

const fields = (input: AnnouncementCreateInput) => ({
  titleAr: input.titleAr,
  titleEn: input.titleEn,
  bodyAr: input.bodyAr,
  bodyEn: input.bodyEn,
  publishAt: input.publishAt,
  expiresAt: input.expiresAt,
  requiresAck: input.requiresAck,
});

export async function createAnnouncement(
  db: DbClient,
  ctx: TenantContext,
  input: AnnouncementCreateInput,
): Promise<{ id: string }> {
  requirePermission(ctx, "announcement.manage");
  return inTenant(db, ctx, async (tx) => {
    const audience = audienceOf(input);
    if (!(await audienceInReach(tx, ctx, audience))) throw new DomainError("FORBIDDEN");
    const data = fields(input);
    const a = await tx.announcement.create({
      data: {
        tenantId: ctx.tenantId,
        ...data,
        audience: audience as Prisma.InputJsonValue,
        createdBy: ctx.userId,
      },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: "announcement.create",
      entityType: "announcement",
      entityId: a.id,
      changes: {
        titleEn: data.titleEn,
        audience,
        publishAt: data.publishAt.toISOString(),
        requiresAck: data.requiresAck,
      },
    });
    return a;
  });
}

/**
 * Edits apply to what members see from now on. Once the audience has been notified, they
 * aren't notified again; before that, a new publish time is picked up by the worker.
 */
export async function updateAnnouncement(
  db: DbClient,
  ctx: TenantContext,
  input: AnnouncementUpdateInput,
): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const a = await managed(tx, ctx, input.announcementId, true);
    if (input.expectedVersion !== undefined && input.expectedVersion !== a.version) throw new DomainError("CONFLICT");
    const audience = audienceOf(input);
    if (!(await audienceInReach(tx, ctx, audience))) throw new DomainError("FORBIDDEN");
    const before = row(a);
    const data = fields(input);
    const changes = diff(
      {
        ...fields({ ...before, audienceKind: "tenant", audienceIds: [] }),
        publishAt: before.publishAt.toISOString(),
        expiresAt: before.expiresAt?.toISOString() ?? null,
        audience: JSON.stringify(before.audience),
      },
      {
        ...data,
        publishAt: data.publishAt.toISOString(),
        expiresAt: data.expiresAt?.toISOString() ?? null,
        audience: JSON.stringify(audience),
      },
    );
    if (Object.keys(changes).length === 0) return;
    await tx.announcement.update({
      where: { id: a.id },
      data: {
        ...data,
        audience: audience as Prisma.InputJsonValue,
        updatedBy: ctx.userId,
        version: { increment: 1 },
      },
    });
    await audit(tx, ctx, { action: "announcement.update", entityType: "announcement", entityId: a.id, changes });
  });
}

/** Removed from members' view; kept for the audit trail. */
export async function deleteAnnouncement(db: DbClient, ctx: TenantContext, announcementId: string): Promise<void> {
  await inTenant(db, ctx, async (tx) => {
    const a = await managed(tx, ctx, announcementId, true);
    await tx.announcement.update({
      where: { id: a.id },
      data: { deletedAt: ctx.now(), updatedBy: ctx.userId, version: { increment: 1 } },
    });
    await audit(tx, ctx, { action: "announcement.delete", entityType: "announcement", entityId: a.id });
  });
}

/** What the audience picker offers: the manager's companies, branches, departments and the roles. */
export async function audienceOptions(db: DbClient, ctx: TenantContext) {
  requirePermission(ctx, "announcement.manage");
  return inTenant(db, ctx, async (tx) => {
    const [companies, branches, departments, roles] = await Promise.all([
      tx.company.findMany({
        where: { tenantId: ctx.tenantId, active: true },
        select: { id: true, nameAr: true, nameEn: true },
        orderBy: { nameEn: "asc" },
      }),
      tx.branch.findMany({
        where: { tenantId: ctx.tenantId, active: true },
        select: { id: true, companyId: true, nameAr: true, nameEn: true },
        orderBy: { nameEn: "asc" },
      }),
      tx.department.findMany({
        where: { tenantId: ctx.tenantId, active: true },
        select: { id: true, companyId: true, nameAr: true, nameEn: true },
        orderBy: { nameEn: "asc" },
      }),
      tx.role.findMany({
        where: { tenantId: ctx.tenantId, active: true, isOwnerRole: false },
        select: { id: true, nameAr: true, nameEn: true },
        orderBy: { nameEn: "asc" },
      }),
    ]);
    const workspace = may(ctx, "announcement.manage", {});
    const inReach = <T extends { id: string; companyId?: string }>(items: T[], target: (i: T) => Promise<boolean>) =>
      Promise.all(items.map(async (i) => ((await target(i)) ? [i] : []))).then((r) => r.flat());
    return {
      workspace,
      companies: await inReach(companies, async (c) => may(ctx, "announcement.manage", companyTarget(c.id))),
      branches: await inReach(branches, async (b) => may(ctx, "announcement.manage", branchTarget(b))),
      departments: await inReach(departments, async (d) =>
        may(ctx, "announcement.manage", await departmentTarget(tx, ctx.tenantId, d)),
      ),
      roles: workspace ? roles : [],
    };
  });
}
