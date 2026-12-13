// The daily tenant purge (Phase 17, PRD §12.2): files first (keeping Dm HR's invoice PDFs), then
// `purge_tenant` with the platform audit entry in one transaction; a failure leaves the tenant
// cancelled for the next run and doesn't stop the others. The SQL itself is tested against the
// database in apps/web's payroll suite.
import type { DbClient } from "@dmhr/database";
import type { Storage } from "@dmhr/storage";
import { describe, expect, it, vi } from "vitest";
import { PURGE_TENANTS_PER_RUN, purgeDueTenants } from "../src/tenants/purge";

const now = new Date("2026-12-13T00:45:00Z");
const A = "0193b1e2-7c4a-7d1e-9f00-00000000000a";
const B = "0193b1e2-7c4a-7d1e-9f00-00000000000b";

function fakes(opts: { failSqlFor?: string } = {}) {
  const calls: string[] = [];
  const tx = {
    $queryRaw: vi.fn(async (_s: TemplateStringsArray, tenantId: string) => {
      calls.push(`sql:${tenantId}`);
      if (tenantId === opts.failSqlFor) throw new Error("purge failed");
      return [{ counts: { employee: 3 } }];
    }),
    platformAuditLog: { create: vi.fn(async () => ({})) },
  };
  const db = {
    tenant: { findMany: vi.fn().mockResolvedValue([{ id: A }, { id: B }]) },
    invoice: {
      findMany: vi.fn(async ({ where }: { where: { tenantId: string } }) =>
        where.tenantId === A ? [{ pdfKey: `t/${A}/invoices/inv-1` }] : [],
      ),
    },
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const storage = {
    removePrefix: vi.fn(async (prefix: string) => {
      calls.push(`files:${prefix}`);
      return 7;
    }),
  };
  return {
    db,
    tx,
    storage,
    calls,
    run: () => purgeDueTenants(db as unknown as DbClient, storage as unknown as Storage, now),
  };
}

describe("purgeDueTenants", () => {
  it("picks cancelled tenants past their export window, a few per run, oldest first", async () => {
    const { db, run } = fakes();
    await run();
    expect(db.tenant.findMany).toHaveBeenCalledWith({
      where: { status: "cancelled", purgeAfter: { lte: now } },
      select: { id: true },
      orderBy: { purgeAfter: "asc" },
      take: PURGE_TENANTS_PER_RUN,
    });
  });

  it("deletes the files (keeping invoice PDFs) before the rows, and audits each purge", async () => {
    const { storage, tx, calls, run } = fakes();
    const summary = await run();
    expect(summary).toEqual({ purged: [A, B], failed: [] });
    expect(calls).toEqual([`files:t/${A}/`, `sql:${A}`, `files:t/${B}/`, `sql:${B}`]);
    expect(storage.removePrefix).toHaveBeenCalledWith(`t/${A}/`, new Set([`t/${A}/invoices/inv-1`]));
    expect(tx.platformAuditLog.create).toHaveBeenCalledWith({
      data: {
        actorUserId: null,
        action: "tenant.purged",
        targetTenantId: A,
        details: { files: 7, keptFiles: 1, rows: { employee: 3 } },
      },
    });
  });

  it("reports a failed tenant and carries on with the next", async () => {
    const { tx, run } = fakes({ failSqlFor: A });
    const summary = await run();
    expect(summary).toEqual({ purged: [B], failed: [{ tenantId: A, error: "purge failed" }] });
    expect(tx.platformAuditLog.create).toHaveBeenCalledTimes(1);
  });
});
