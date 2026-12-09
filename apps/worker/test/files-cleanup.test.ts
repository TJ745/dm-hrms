// The daily files cleanup (Phases 7–8, ARCHITECTURE §11): abandoned uploads are marked deleted,
// deleted files lose their stored object and get `purged_at`, a still-referenced file is never
// purged, and a storage failure leaves the row for the next run.
import type { DbClient } from "@dmhr/database";
import type { Storage } from "@dmhr/storage";
import { describe, expect, it, vi } from "vitest";
import { cleanupFiles, PENDING_TTL_MS, PURGE_BATCH } from "../src/files/cleanup";

const now = new Date("2026-12-09T03:15:00Z");

function fakes(files: { id: string; storageKey: string }[], opts: { kept?: number; failKey?: string } = {}) {
  const db = {
    fileObject: {
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
      count: vi.fn().mockResolvedValue(opts.kept ?? 0),
      findMany: vi.fn().mockResolvedValue(files),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const storage = {
    remove: vi.fn(async (key: string) => {
      if (key === opts.failKey) throw new Error("storage down");
    }),
  };
  return { db, storage, run: () => cleanupFiles(db as unknown as DbClient, storage as unknown as Storage, now) };
}

describe("cleanupFiles", () => {
  it("marks uploads pending for more than a day as deleted", async () => {
    const { db, run } = fakes([]);
    const summary = await run();
    expect(db.fileObject.updateMany).toHaveBeenCalledWith({
      where: { state: "pending", createdAt: { lt: new Date(now.getTime() - PENDING_TTL_MS) } },
      data: { state: "deleted", deletedAt: now },
    });
    expect(summary).toEqual({ abandoned: 2, purged: 0, kept: 0, failed: 0 });
  });

  it("purges only unreferenced deleted files, oldest first, in bounded batches", async () => {
    const { db, run } = fakes([]);
    await run();
    expect(db.fileObject.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          state: "deleted",
          purgedAt: null,
          NOT: {
            OR: [
              { companyLogoOf: { some: {} } },
              { employeePhotoOf: { some: {} } },
              { documentVersions: { some: {} } },
              { importBatches: { some: {} } },
            ],
          },
        },
        orderBy: { createdAt: "asc" },
        take: PURGE_BATCH,
      }),
    );
  });

  it("removes each object, then records purged_at", async () => {
    const files = [
      { id: "f1", storageKey: "t/logos/f1" },
      { id: "f2", storageKey: "t/logos/f2" },
    ];
    const { db, storage, run } = fakes(files);
    const summary = await run();
    expect(storage.remove.mock.calls.map(([k]) => k)).toEqual(["t/logos/f1", "t/logos/f2"]);
    expect(db.fileObject.update).toHaveBeenCalledTimes(2);
    expect(db.fileObject.update).toHaveBeenCalledWith({
      where: { id: "f1" },
      data: { purgedAt: expect.any(Date) as Date },
    });
    expect(summary.purged).toBe(2);
  });

  it("leaves the row unpurged when storage fails, so the next run retries", async () => {
    const files = [
      { id: "f1", storageKey: "t/logos/f1" },
      { id: "f2", storageKey: "t/logos/f2" },
    ];
    const { db, run } = fakes(files, { failKey: "t/logos/f1" });
    const summary = await run();
    expect(db.fileObject.update).toHaveBeenCalledTimes(1);
    expect(db.fileObject.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "f2" } }));
    expect(summary).toMatchObject({ purged: 1, failed: 1 });
  });

  it("reports deleted files that are still referenced without touching them", async () => {
    const { storage, run } = fakes([], { kept: 3 });
    const summary = await run();
    expect(summary.kept).toBe(3);
    expect(storage.remove).not.toHaveBeenCalled();
  });
});
