import type { DbClient, Prisma } from "@dmhr/database";
import type { Storage } from "@dmhr/storage";

/** Tenants purged per run; the rest wait for the next day. */
export const PURGE_TENANTS_PER_RUN = 5;
/** A large tenant's rows go in one transaction (so a failure leaves it whole and retryable). */
const PURGE_TX = { timeout: 30 * 60_000, maxWait: 60_000 };

export type PurgeSummary = { purged: string[]; failed: { tenantId: string; error: string }[] };

/**
 * The daily tenant purge (Phase 17, PRD §12.2, Q12): cancelled tenants whose 90-day export
 * window has passed lose their data for good. For each one:
 *
 * 1. The stored files under the tenant's prefix are deleted, except Dm HR's own invoice and
 *    credit-note PDFs, which the platform keeps with the invoices.
 * 2. `purge_tenant` deletes the tenant's rows (keeping invoices, payments, the billing profile,
 *    subscription and usage history, and payroll and financial audit entries) and marks the
 *    tenant `purged`, in one transaction with the platform audit entry.
 *
 * Files go first: if anything fails, the tenant is still `cancelled` and the next run repeats
 * both steps. Runs as the platform role.
 */
export async function purgeDueTenants(db: DbClient, storage: Storage, now = new Date()): Promise<PurgeSummary> {
  const due = await db.tenant.findMany({
    where: { status: "cancelled", purgeAfter: { lte: now } },
    select: { id: true },
    orderBy: { purgeAfter: "asc" },
    take: PURGE_TENANTS_PER_RUN,
  });
  const summary: PurgeSummary = { purged: [], failed: [] };
  for (const { id: tenantId } of due) {
    try {
      const invoices = await db.invoice.findMany({
        where: { tenantId, pdfKey: { not: null } },
        select: { pdfKey: true },
      });
      const keep = new Set(invoices.map((i) => i.pdfKey!));
      const files = await storage.removePrefix(`t/${tenantId.toLowerCase()}/`, keep);
      await db.$transaction(async (tx) => {
        const [row] = await tx.$queryRaw<{ counts: Record<string, number> }[]>`
          SELECT purge_tenant(${tenantId}::uuid) AS counts`;
        await tx.platformAuditLog.create({
          data: {
            actorUserId: null,
            action: "tenant.purged",
            targetTenantId: tenantId,
            details: { files, keptFiles: keep.size, rows: row?.counts ?? {} } as Prisma.InputJsonValue,
          },
        });
      }, PURGE_TX);
      summary.purged.push(tenantId);
    } catch (error) {
      summary.failed.push({ tenantId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return summary;
}
