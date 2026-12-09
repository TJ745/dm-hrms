import type { DbClient } from "@dmhr/database";
import type { Storage } from "@dmhr/storage";

/** Uploads not confirmed within a day are abandoned (ARCHITECTURE §11). */
export const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
/** Objects removed per run; the rest wait for the next run. */
export const PURGE_BATCH = 500;

/** Every place a file can be referenced from (logos, photos, document versions, imports). */
const REFERENCED = [
  { companyLogoOf: { some: {} } },
  { employeePhotoOf: { some: {} } },
  { documentVersions: { some: {} } },
  { importBatches: { some: {} } },
];

export type CleanupSummary = { abandoned: number; purged: number; kept: number; failed: number };

/**
 * The daily files cleanup (Phase 7): marks abandoned uploads deleted, then removes the stored
 * objects of deleted files and records when (`purged_at`). The row stays as the record; a
 * file still referenced (defence in depth) is never purged. Runs as the platform role.
 */
export async function cleanupFiles(db: DbClient, storage: Storage, now = new Date()): Promise<CleanupSummary> {
  const abandoned = await db.fileObject.updateMany({
    where: { state: "pending", createdAt: { lt: new Date(now.getTime() - PENDING_TTL_MS) } },
    data: { state: "deleted", deletedAt: now },
  });

  // A deleted file that is still referenced is left alone, and is excluded from the batch so it
  // can never crowd out purgeable files; `kept` counts them so the log shows the anomaly.
  const kept = await db.fileObject.count({
    where: { state: "deleted", purgedAt: null, OR: REFERENCED },
  });
  const files = await db.fileObject.findMany({
    where: { state: "deleted", purgedAt: null, NOT: { OR: REFERENCED } },
    select: { id: true, storageKey: true },
    orderBy: { createdAt: "asc" },
    take: PURGE_BATCH,
  });
  let purged = 0;
  let failed = 0;
  for (const file of files) {
    try {
      await storage.remove(file.storageKey);
      await db.fileObject.update({ where: { id: file.id }, data: { purgedAt: new Date() } });
      purged += 1;
    } catch {
      failed += 1;
    }
  }
  return { abandoned: abandoned.count, purged, kept, failed };
}
