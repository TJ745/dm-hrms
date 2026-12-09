import { closeDueDays } from "@dmhr/attendance";
import { loadEntitlements } from "@dmhr/billing";
import { type DbClient, createClient } from "@dmhr/database";
import type { PgBoss } from "pg-boss";
import { runningTenants } from "../employees/audience";
import type { WorkerEnv } from "../env";
import { log } from "../log";
import { QUEUES, SYSTEM_TZ } from "../queues";

/**
 * Attendance jobs (Phase 9): every hour, the days whose close time has passed are calculated
 * as closed, so absences and missing check-outs count (CALCULATIONS §4.1). Tenants without the
 * attendance module are skipped. A singleton queue: one run at a time across workers.
 */
export async function startAttendance(boss: PgBoss, env: WorkerEnv): Promise<() => Promise<void>> {
  const db = createClient({
    connectionString: env.DATABASE_URL_PLATFORM,
    applicationName: "dmhr-worker-attendance",
    max: 2,
  });
  const queue = { policy: "singleton" as const, retryLimit: 2, retryDelay: 300, deleteAfterSeconds: 7 * 86_400 };
  await boss.createQueue(QUEUES.attendanceClose, queue);
  await boss.schedule(QUEUES.attendanceClose, "5 * * * *", null, { tz: SYSTEM_TZ });
  await boss.work(QUEUES.attendanceClose, async () => {
    const summary = await closeAttendanceDays(db);
    log("info", "attendance days closed", summary);
  });
  return async () => {
    await db.$disconnect();
  };
}

export async function closeAttendanceDays(db: DbClient, now = new Date()) {
  const total = { tenants: 0, employees: 0, closed: 0, failed: 0 };
  for (const tenant of await runningTenants(db)) {
    const entitlements = await loadEntitlements(db, tenant.id);
    if (!entitlements?.features.has("attendance")) continue;
    const s = await closeDueDays(db, tenant.id, now);
    total.tenants += 1;
    total.employees += s.employees;
    total.closed += s.closed;
    total.failed += s.failed;
  }
  return total;
}
