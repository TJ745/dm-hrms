import "server-only";
import { emailOwners, getSetting, putSetting, type Maintenance, type Seller } from "@dmhr/billing";
import { Decimal, type LimitCode, LIMIT_CODES } from "@dmhr/business-logic";
import type { PlatformRole, Prisma, TenantStatus } from "@dmhr/database";
import { platformDb } from "./db";

/**
 * Queries and writes of the platform console (MODULES A). Cross-tenant, on the platform role.
 * Nothing here checks who is asking: every export is called from src/server/dal/platform,
 * after the platform-admin, 2FA and permission checks.
 */

const PAGE = 25;
const money = (v: { toString(): string }) => new Decimal(v.toString()).toFixed(2);

export type PlatformAdminRow = { userId: string; role: PlatformRole; active: boolean; twoFactorEnabled: boolean };

export async function platformAdminOf(userId: string): Promise<PlatformAdminRow | null> {
  const row = await platformDb().platformAdmin.findUnique({
    where: { userId },
    select: { userId: true, role: true, active: true, user: { select: { twoFactorEnabled: true } } },
  });
  return row
    ? { userId: row.userId, role: row.role, active: row.active, twoFactorEnabled: row.user.twoFactorEnabled }
    : null;
}

export async function writePlatformAudit(entry: {
  actorUserId: string | null;
  action: string;
  targetTenantId?: string | null;
  details?: Record<string, unknown>;
  ip?: string | null;
  requestId?: string | null;
}): Promise<void> {
  await platformDb().platformAuditLog.createMany({
    data: [
      {
        actorUserId: entry.actorUserId,
        action: entry.action,
        targetTenantId: entry.targetTenantId ?? null,
        details: (entry.details ?? {}) as Prisma.InputJsonValue,
        ip: entry.ip ?? null,
        requestId: entry.requestId ?? null,
      },
    ],
  });
}

// --- Dashboard ---------------------------------------------------------------------------

export async function dashboardStats(now: Date) {
  const db = platformDb();
  const byStatus = await db.tenant.groupBy({ by: ["status"], _count: { _all: true } });
  const weekAhead = new Date(now.getTime() + 7 * 86_400_000);
  const monthAgo = new Date(now.getTime() - 30 * 86_400_000);
  const trialsEnding = await db.tenant.findMany({
    where: { status: "trialing", trialEndsAt: { gte: now, lte: weekAhead } },
    select: { id: true, name: true, slug: true, trialEndsAt: true },
    orderBy: { trialEndsAt: "asc" },
    take: 10,
  });
  const pastDue = await db.subscription.findMany({
    where: { status: "past_due" },
    select: { pastDueSince: true, tenant: { select: { id: true, name: true, slug: true } } },
    orderBy: { pastDueSince: "asc" },
    take: 10,
  });
  const signups = await db.tenant.count({ where: { createdAt: { gte: monthAgo } } });
  // Monthly recurring revenue: each paying subscription's last regular invoice, as a monthly amount (before VAT).
  const paying = await db.subscription.findMany({
    where: { status: { in: ["active", "past_due"] }, interval: { not: null } },
    select: { tenantId: true, interval: true },
  });
  let mrr = new Decimal(0);
  for (const s of paying) {
    const last = await db.invoice.findFirst({
      where: { tenantId: s.tenantId, kind: "invoice", reason: { in: ["subscription_start", "renewal"] } },
      orderBy: { issuedAt: "desc" },
      select: { subtotal: true },
    });
    if (last) mrr = mrr.plus(new Decimal(last.subtotal.toString()).div(s.interval === "annual" ? 12 : 1));
  }
  const zatcaPending = await db.invoice.count({ where: { zatcaStatus: "pending", status: { not: "draft" } } });
  const zatcaRejected = await db.invoice.count({ where: { zatcaStatus: "rejected" } });
  const recent = await recentActivity({ page: 1, take: 10 });
  return {
    byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])) as Partial<
      Record<TenantStatus, number>
    >,
    trialsEnding,
    pastDue: pastDue.map((p) => ({ ...p.tenant, since: p.pastDueSince })),
    signups,
    mrr: mrr.toFixed(2),
    zatcaPending,
    zatcaRejected,
    recent: recent.rows,
  };
}

// --- Tenants -----------------------------------------------------------------------------

export async function searchTenants(filter: { q?: string; status?: TenantStatus; page: number }) {
  const where: Prisma.TenantWhereInput = {
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.q
      ? {
          OR: [{ name: { contains: filter.q, mode: "insensitive" } }, { slug: { contains: filter.q.toLowerCase() } }],
        }
      : {}),
  };
  const db = platformDb();
  const [total, rows] = [
    await db.tenant.count({ where }),
    await db.tenant.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filter.page - 1) * PAGE,
      take: PAGE,
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        trialEndsAt: true,
        createdAt: true,
        subscription: { select: { interval: true, planVersion: { select: { plan: { select: { code: true } } } } } },
      },
    }),
  ];
  return {
    total,
    pageSize: PAGE,
    rows: rows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      status: r.status,
      trialEndsAt: r.trialEndsAt,
      createdAt: r.createdAt,
      planCode: r.subscription?.planVersion.plan.code ?? null,
      interval: r.subscription?.interval ?? null,
    })),
  };
}

export async function tenantDetail(tenantId: string) {
  const db = platformDb();
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    include: {
      subscription: { include: { planVersion: { include: { plan: true } }, paymentMethod: true } },
      featureOverrides: true,
      limitOverrides: true,
      billingProfile: true,
    },
  });
  if (!tenant) return null;
  const owners = await db.tenantMembership.findMany({
    where: { tenantId, status: "active", isSupportGrant: false, roles: { some: { role: { isOwnerRole: true } } } },
    select: { user: { select: { name: true, email: true } } },
  });
  const members = await db.tenantMembership.count({ where: { tenantId, status: "active", isSupportGrant: false } });
  const openOwnerInvitation = await db.invitation.findFirst({
    where: { tenantId, acceptedAt: null, revokedAt: null, invitedByMembershipId: null },
    select: { id: true, email: true, expiresAt: true },
  });
  const usage = await db.usageSnapshot.findFirst({ where: { tenantId }, orderBy: { date: "desc" } });
  const invoices = await db.invoice.findMany({
    where: { tenantId, status: { not: "draft" } },
    orderBy: { issuedAt: "desc" },
    take: 20,
    select: { id: true, number: true, kind: true, total: true, status: true, zatcaStatus: true, issuedAt: true },
  });
  const grants = await db.supportAccessGrant.findMany({
    where: { tenantId },
    orderBy: { requestedAt: "desc" },
    take: 10,
    include: { platformUser: { select: { name: true } } },
  });
  const activity = await db.platformAuditLog.findMany({
    where: { targetTenantId: tenantId },
    orderBy: { occurredAt: "desc" },
    take: 20,
  });
  const planLimits = tenant.subscription
    ? await db.planLimit.findMany({ where: { planVersionId: tenant.subscription.planVersionId } })
    : [];
  const planFeatures = tenant.subscription
    ? await db.planFeature.findMany({ where: { planVersionId: tenant.subscription.planVersionId } })
    : [];
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    status: tenant.status,
    suspendedReason: tenant.suspendedReason,
    trialEndsAt: tenant.trialEndsAt,
    cancelledAt: tenant.cancelledAt,
    purgeAfter: tenant.purgeAfter,
    createdAt: tenant.createdAt,
    subscription: tenant.subscription
      ? {
          status: tenant.subscription.status,
          suspensionCause: tenant.subscription.suspensionCause,
          planCode: tenant.subscription.planVersion.plan.code,
          planNameEn: tenant.subscription.planVersion.plan.nameEn,
          planNameAr: tenant.subscription.planVersion.plan.nameAr,
          planVersion: tenant.subscription.planVersion.version,
          interval: tenant.subscription.interval,
          currentPeriodEnd: tenant.subscription.currentPeriodEnd,
          cancelAtPeriodEnd: tenant.subscription.cancelAtPeriodEnd,
          pastDueSince: tenant.subscription.pastDueSince,
          card: tenant.subscription.paymentMethod
            ? { brand: tenant.subscription.paymentMethod.brand, last4: tenant.subscription.paymentMethod.last4 }
            : null,
        }
      : null,
    planFeatures: planFeatures.map((f) => f.featureCode),
    planLimits: Object.fromEntries(planLimits.map((l) => [l.limitCode, l.value])) as Partial<Record<LimitCode, number>>,
    featureOverrides: tenant.featureOverrides.map((o) => ({
      code: o.featureCode,
      enabled: o.enabled,
      reason: o.reason,
    })),
    limitOverrides: tenant.limitOverrides.map((o) => ({ code: o.limitCode, value: o.value, reason: o.reason })),
    billingProfile: tenant.billingProfile
      ? {
          legalName: tenant.billingProfile.legalName,
          vatNumber: tenant.billingProfile.vatNumber,
          email: tenant.billingProfile.billingEmail,
        }
      : null,
    owners: owners.map((o) => o.user),
    members,
    openOwnerInvitation,
    usage: usage
      ? {
          date: usage.date,
          values: {
            active_employees: usage.activeEmployees,
            companies: usage.companies,
            branches: usage.branches,
            admin_users: usage.adminUsers,
            storage_gb: Number(usage.storageBytes / 1_000_000_000n),
          } satisfies Record<LimitCode, number>,
        }
      : null,
    invoices: invoices.map((i) => ({ ...i, total: money(i.total) })),
    grants: grants.map((g) => ({
      id: g.id,
      requester: g.platformUser.name,
      reason: g.reason,
      status: g.status,
      requestedAt: g.requestedAt,
      endsAt: g.endsAt,
    })),
    activity,
  };
}

export async function requestSupportAccess(input: {
  tenantId: string;
  platformUserId: string;
  reason: string;
  hours: number;
  appUrl: string;
}): Promise<string | null> {
  const db = platformDb();
  return db.$transaction(async (tx) => {
    const tenant = await tx.tenant.findUnique({ where: { id: input.tenantId }, select: { slug: true, status: true } });
    if (!tenant || tenant.status === "purged") return null;
    const requester = await tx.user.findUniqueOrThrow({ where: { id: input.platformUserId }, select: { name: true } });
    const grant = await tx.supportAccessGrant.create({
      data: {
        tenantId: input.tenantId,
        platformUserId: input.platformUserId,
        reason: input.reason,
        durationMinutes: input.hours * 60,
      },
      select: { id: true },
    });
    await emailOwners(
      tx,
      input.tenantId,
      "support_access_requested",
      {
        requesterName: requester.name,
        reason: input.reason,
        hours: String(input.hours),
        link: `${input.appUrl}/${tenant.slug}/support-access`,
      },
      { includeBillingContact: false },
    );
    await tx.platformAuditLog.createMany({
      data: [
        {
          actorUserId: input.platformUserId,
          action: "support_access.request",
          targetTenantId: input.tenantId,
          details: { grantId: grant.id, reason: input.reason, hours: input.hours },
        },
      ],
    });
    return grant.id;
  });
}

/** The tenant slug for support staff to open an approved grant. */
export async function approvedGrantSlug(platformUserId: string, tenantId: string, now: Date): Promise<string | null> {
  const g = await platformDb().supportAccessGrant.findFirst({
    where: { tenantId, platformUserId, status: "approved", startsAt: { lte: now }, endsAt: { gt: now } },
    select: { tenant: { select: { slug: true } } },
  });
  return g?.tenant.slug ?? null;
}

// --- Invoices ----------------------------------------------------------------------------

export async function listPlatformInvoices(filter: { zatca?: "pending" | "cleared" | "rejected"; page: number }) {
  const db = platformDb();
  const where: Prisma.InvoiceWhereInput = {
    status: { not: "draft" },
    ...(filter.zatca ? { zatcaStatus: filter.zatca } : {}),
  };
  const total = await db.invoice.count({ where });
  const rows = await db.invoice.findMany({
    where,
    orderBy: { issuedAt: "desc" },
    skip: (filter.page - 1) * PAGE,
    take: PAGE,
    select: {
      id: true,
      number: true,
      kind: true,
      total: true,
      status: true,
      zatcaStatus: true,
      zatcaMessages: true,
      zatcaAttempts: true,
      issuedAt: true,
      tenant: { select: { id: true, name: true } },
    },
  });
  return { total, pageSize: PAGE, rows: rows.map((r) => ({ ...r, total: money(r.total) })) };
}

// --- Plans -------------------------------------------------------------------------------

export async function listPlans() {
  const plans = await platformDb().plan.findMany({
    orderBy: { sort: "asc" },
    include: {
      versions: {
        orderBy: { version: "desc" },
        include: { features: true, limits: true, _count: { select: { subscriptions: true } } },
      },
    },
  });
  return plans.map((p) => ({
    id: p.id,
    code: p.code,
    nameAr: p.nameAr,
    nameEn: p.nameEn,
    status: p.status,
    isTrialPlan: p.isTrialPlan,
    versions: p.versions.map((v) => ({
      id: v.id,
      version: v.version,
      monthlyPrice: money(v.monthlyPrice),
      annualPrice: money(v.annualPrice),
      publishedAt: v.publishedAt,
      subscribers: v._count.subscriptions,
      features: v.features.map((f) => f.featureCode),
      limits: Object.fromEntries(v.limits.map((l) => [l.limitCode, l.value])) as Partial<Record<LimitCode, number>>,
    })),
  }));
}

export async function createPlan(input: { code: string; nameAr: string; nameEn: string }, actorUserId: string) {
  const db = platformDb();
  const max = await db.plan.aggregate({ _max: { sort: true } });
  const plan = await db.plan.create({
    data: { ...input, sort: (max._max.sort ?? 0) + 1, status: "active" },
    select: { id: true },
  });
  // Version 1 starts as a free draft with no features: the super admin fills it in and publishes.
  await db.planVersion.create({
    data: { planId: plan.id, version: 1, monthlyPrice: "0", annualPrice: "0", createdBy: actorUserId },
  });
  return plan.id;
}

/** A new draft from the newest version (prices, features and limits copied). One draft at a time. */
export async function createDraftVersion(planId: string, actorUserId: string): Promise<string | null> {
  const db = platformDb();
  return db.$transaction(async (tx) => {
    const draft = await tx.planVersion.findFirst({ where: { planId, publishedAt: null }, select: { id: true } });
    if (draft) return draft.id;
    const latest = await tx.planVersion.findFirst({
      where: { planId },
      orderBy: { version: "desc" },
      include: { features: true, limits: true },
    });
    if (!latest) return null;
    const created = await tx.planVersion.create({
      data: {
        planId,
        version: latest.version + 1,
        monthlyPrice: latest.monthlyPrice,
        annualPrice: latest.annualPrice,
        createdBy: actorUserId,
      },
      select: { id: true },
    });
    await tx.planFeature.createMany({
      data: latest.features.map((f) => ({ planVersionId: created.id, featureCode: f.featureCode })),
    });
    await tx.planLimit.createMany({
      data: latest.limits.map((l) => ({ planVersionId: created.id, limitCode: l.limitCode, value: l.value })),
    });
    return created.id;
  });
}

/** Edits a draft version. Published versions never change (D36). */
export async function saveDraftVersion(input: {
  planVersionId: string;
  monthlyPrice: string;
  annualPrice: string;
  features: string[];
  limits: Partial<Record<LimitCode, number | null>>;
}): Promise<boolean> {
  const db = platformDb();
  return db.$transaction(async (tx) => {
    const updated = await tx.planVersion.updateMany({
      where: { id: input.planVersionId, publishedAt: null },
      data: { monthlyPrice: input.monthlyPrice, annualPrice: input.annualPrice },
    });
    if (updated.count === 0) return false;
    await tx.planFeature.deleteMany({ where: { planVersionId: input.planVersionId } });
    await tx.planFeature.createMany({
      data: input.features.map((featureCode) => ({ planVersionId: input.planVersionId, featureCode })),
    });
    await tx.planLimit.deleteMany({ where: { planVersionId: input.planVersionId } });
    await tx.planLimit.createMany({
      data: LIMIT_CODES.filter((c) => input.limits[c] !== null && input.limits[c] !== undefined).map((c) => ({
        planVersionId: input.planVersionId,
        limitCode: c,
        value: input.limits[c]!,
      })),
    });
    return true;
  });
}

/** Publishing makes the version the one new subscribers get; existing subscribers keep theirs. */
export async function publishVersion(planVersionId: string, now: Date): Promise<{ planId: string } | null> {
  const db = platformDb();
  const v = await db.planVersion.findFirst({
    where: { id: planVersionId, publishedAt: null },
    select: { planId: true },
  });
  if (!v) return null;
  await db.planVersion.update({ where: { id: planVersionId }, data: { publishedAt: now } });
  return v;
}

export async function setPlanStatus(planId: string, status: "active" | "archived"): Promise<boolean> {
  const db = platformDb();
  const plan = await db.plan.findUnique({ where: { id: planId }, select: { isTrialPlan: true } });
  // The trial plan can't be archived: new workspaces need it (D11).
  if (!plan || (plan.isTrialPlan && status === "archived")) return false;
  await db.plan.update({ where: { id: planId }, data: { status } });
  return true;
}

// --- Settings ----------------------------------------------------------------------------

export async function platformSettings() {
  const db = platformDb();
  const egs = await db.zatcaEgs.findMany({
    orderBy: { createdAt: "desc" },
    take: 5,
    select: {
      id: true,
      environment: true,
      status: true,
      commonName: true,
      icv: true,
      createdAt: true,
      activatedAt: true,
    },
  });
  return {
    seller: await getSetting(db, "seller"),
    maintenance: await getSetting(db, "maintenance"),
    egs: egs.map((e) => ({ ...e, icv: Number(e.icv) })),
  };
}

export async function saveSeller(value: Seller, userId: string) {
  await putSetting(platformDb(), "seller", value, userId);
}

export async function saveMaintenance(value: Maintenance, userId: string) {
  await putSetting(platformDb(), "maintenance", value, userId);
}

// --- Staff -------------------------------------------------------------------------------

export async function listStaff() {
  const rows = await platformDb().platformAdmin.findMany({
    orderBy: { createdAt: "asc" },
    include: { user: { select: { name: true, email: true, twoFactorEnabled: true } } },
  });
  return rows.map((r) => ({
    userId: r.userId,
    name: r.user.name,
    email: r.user.email,
    twoFactorEnabled: r.user.twoFactorEnabled,
    role: r.role,
    active: r.active,
  }));
}

/** Adds platform staff by the email of an existing Dm HR account. */
export async function addStaff(
  email: string,
  role: PlatformRole,
  actorUserId: string,
): Promise<"added" | "no_user" | "exists"> {
  const db = platformDb();
  const user = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) return "no_user";
  const existing = await db.platformAdmin.findUnique({ where: { userId: user.id } });
  if (existing) return "exists";
  await db.platformAdmin.create({ data: { userId: user.id, role, createdBy: actorUserId } });
  return "added";
}

/** Changes a staff member's role or turns them off. The last active super admin stays. */
export async function updateStaff(input: {
  userId: string;
  role: PlatformRole;
  active: boolean;
}): Promise<"ok" | "not_found" | "last_super_admin"> {
  const db = platformDb();
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT user_id FROM platform_admin WHERE role = 'super_admin' FOR UPDATE`;
    const row = await tx.platformAdmin.findUnique({ where: { userId: input.userId } });
    if (!row) return "not_found";
    const losesSuper = row.role === "super_admin" && row.active && (input.role !== "super_admin" || !input.active);
    if (losesSuper) {
      const supers = await tx.platformAdmin.count({ where: { role: "super_admin", active: true } });
      if (supers <= 1) return "last_super_admin";
    }
    await tx.platformAdmin.update({
      where: { userId: input.userId },
      data: { role: input.role, active: input.active },
    });
    return "ok";
  });
}

// --- Activity ----------------------------------------------------------------------------

export async function recentActivity(filter: { page: number; take?: number; tenantId?: string }) {
  const db = platformDb();
  const take = filter.take ?? PAGE;
  const where: Prisma.PlatformAuditLogWhereInput = filter.tenantId ? { targetTenantId: filter.tenantId } : {};
  const total = await db.platformAuditLog.count({ where });
  const rows = await db.platformAuditLog.findMany({
    where,
    orderBy: { occurredAt: "desc" },
    skip: (filter.page - 1) * take,
    take,
  });
  const userIds = [...new Set(rows.map((r) => r.actorUserId).filter((v): v is string => !!v))];
  const tenantIds = [...new Set(rows.map((r) => r.targetTenantId).filter((v): v is string => !!v))];
  const users = new Map(
    (await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [
      u.id,
      u.name,
    ]),
  );
  const tenants = new Map(
    (await db.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true } })).map((t) => [
      t.id,
      t.name,
    ]),
  );
  return {
    total,
    pageSize: take,
    rows: rows.map((r) => ({
      id: r.id,
      occurredAt: r.occurredAt,
      action: r.action,
      actor: r.actorUserId ? (users.get(r.actorUserId) ?? null) : null,
      tenantId: r.targetTenantId,
      tenant: r.targetTenantId ? (tenants.get(r.targetTenantId) ?? null) : null,
      details: r.details,
    })),
  };
}
