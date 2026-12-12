import { localDate } from "@dmhr/business-logic";
import { type DbClient, uuidv7 } from "@dmhr/database";
import { announcementAudience, matchesAudience } from "@dmhr/validation";
import { employeeTargets, loadAudience } from "../employees/audience";
import { SYSTEM_TZ } from "../queues";

/**
 * Announcements (Phase 13, MODULES M): once an announcement's publish time has passed, every
 * member of its audience gets an in-app notification (MODULES P), once. The audience rule is the
 * app's own (`matchesAudience`). An announcement that expired before it was announced, or whose
 * tenant isn't running or has no engagement module, is marked done without notifying anyone.
 */
export async function publishAnnouncements(
  db: DbClient,
  now = new Date(),
): Promise<{ published: number; notified: number }> {
  const due = await db.announcement.findMany({
    where: { notifiedAt: null, deletedAt: null, publishAt: { lte: now } },
    orderBy: { publishAt: "asc" },
    take: 50,
    select: { id: true, tenantId: true, titleAr: true, titleEn: true, audience: true, expiresAt: true },
  });
  if (due.length === 0) return { published: 0, notified: 0 };
  const tenants = await db.tenant.findMany({
    where: { id: { in: [...new Set(due.map((a) => a.tenantId))] } },
    select: { id: true, slug: true, defaultLocale: true, status: true },
  });
  const today = localDate(now, SYSTEM_TZ);
  let notified = 0;
  for (const tenant of tenants) {
    const items = due.filter((a) => a.tenantId === tenant.id);
    const running = ["trialing", "active", "past_due"].includes(tenant.status);
    const audience = running ? await loadAudience(db, tenant) : null;
    const enabled = audience?.modules.has("engagement") ?? false;
    const employees = enabled
      ? await db.employee.findMany({
          where: {
            tenantId: tenant.id,
            id: { in: audience!.members.flatMap((m) => (m.employeeId ? [m.employeeId] : [])) },
            status: { not: "exited" },
            deletedAt: null,
          },
          select: { id: true },
        })
      : [];
    const targets = await employeeTargets(
      db,
      tenant.id,
      employees.map((e) => e.id),
      today,
    );
    for (const a of items) {
      const parsed = announcementAudience.safeParse(a.audience);
      const live = enabled && parsed.success && (a.expiresAt === null || a.expiresAt > now);
      const recipients = live
        ? audience!.members.filter((m) => {
            const t = m.employeeId ? targets.get(m.employeeId) : undefined;
            return matchesAudience(parsed.data!, {
              roleIds: m.roleIds,
              position: t
                ? { companyId: t.companyId!, branchId: t.branchId!, departmentPath: t.departmentPath ?? [] }
                : null,
            });
          })
        : [];
      await db.$transaction(async (tx) => {
        // Claimed first, so a repeated run never notifies twice.
        const claimed = await tx.announcement.updateMany({
          where: { tenantId: tenant.id, id: a.id, notifiedAt: null },
          data: { notifiedAt: now },
        });
        if (claimed.count !== 1 || recipients.length === 0) return;
        const rows = recipients.map((m) => ({ id: uuidv7(), member: m }));
        await tx.notification.createMany({
          data: rows.map(({ id, member }) => ({
            id,
            tenantId: tenant.id,
            recipientMembershipId: member.membershipId,
            category: "announcements",
            eventCode: "engagement.announcement",
            params: { titleAr: a.titleAr, titleEn: a.titleEn },
            entityType: "announcement",
            entityId: a.id,
            linkPath: "/announcements",
          })),
        });
        await tx.outboxEvent.createMany({
          data: rows.map(({ id, member }) => ({
            tenantId: tenant.id,
            type: "notification.created",
            payload: { notificationId: id, userId: member.userId, membershipId: member.membershipId },
          })),
        });
      });
      notified += recipients.length;
    }
  }
  return { published: due.length, notified };
}
