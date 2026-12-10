import { runLeaveDay } from "@dmhr/attendance";
import { loadEntitlements } from "@dmhr/billing";
import { localDate } from "@dmhr/business-logic";
import { type DbClient, createClient } from "@dmhr/database";
import type { PgBoss } from "pg-boss";
import { runningTenants } from "../employees/audience";
import type { WorkerEnv } from "../env";
import { log } from "../log";
import { QUEUES, SYSTEM_TZ } from "../queues";

/**
 * Leave jobs (Phase 10): every night, accrual is posted, leave years are closed, carried days
 * expire and balances are reconciled with the ledger (CALCULATIONS §6.1–6.2). Tenants without
 * the leave module are skipped. A singleton queue: one run at a time across workers.
 */
export async function startLeave(boss: PgBoss, env: WorkerEnv): Promise<() => Promise<void>> {
  const db = createClient({
    connectionString: env.DATABASE_URL_PLATFORM,
    applicationName: "dmhr-worker-leave",
    max: 2,
  });
  const queue = { policy: "singleton" as const, retryLimit: 2, retryDelay: 600, deleteAfterSeconds: 7 * 86_400 };
  await boss.createQueue(QUEUES.leaveDaily, queue);
  await boss.schedule(QUEUES.leaveDaily, "20 0 * * *", null, { tz: SYSTEM_TZ });
  await boss.work(QUEUES.leaveDaily, async () => {
    const summary = await runLeave(db);
    log(summary.failed > 0 || summary.fixed > 0 ? "warn" : "info", "leave day run", summary);
  });
  return async () => {
    await db.$disconnect();
  };
}

export async function runLeave(db: DbClient, now = new Date()) {
  const today = localDate(now, SYSTEM_TZ);
  const total = { tenants: 0, employees: 0, posted: 0, closed: 0, expired: 0, fixed: 0, failed: 0 };
  for (const tenant of await runningTenants(db)) {
    const entitlements = await loadEntitlements(db, tenant.id);
    if (!entitlements?.features.has("leave")) continue;
    const s = await runLeaveDay(db, tenant.id, today);
    total.tenants += 1;
    total.employees += s.employees;
    total.posted += s.posted;
    total.closed += s.closed;
    total.expired += s.expired;
    total.fixed += s.fixed;
    total.failed += s.failed;
  }
  return total;
}
