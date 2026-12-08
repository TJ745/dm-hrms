// Phase 4 spike 5 (ARCHITECTURE §18): pg-boss on Neon over the DIRECT connection with the dmhr_jobs role.
// Run: pnpm --filter @dmhr/worker test:integration (needs DATABASE_URL_JOBS from `pnpm db:bootstrap`).
import pg from "pg";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../src/env";

const env = loadEnv();
const boss = new PgBoss({
  connectionString: env.DATABASE_URL_JOBS,
  schema: "pgboss",
  // The schema already exists, owned by dmhr_jobs (db:bootstrap). The jobs role has no
  // CREATE on the database, and CREATE SCHEMA IF NOT EXISTS checks that privilege first.
  createSchema: false,
  application_name: "dmhr-worker-spike",
  max: 3,
});
const QUEUE = "spike.echo";

beforeAll(async () => {
  await boss.start();
  await boss.createQueue(QUEUE);
}, 60_000);

afterAll(async () => {
  await boss.deleteAllJobs(QUEUE);
  await boss.deleteQueue(QUEUE);
  await boss.stop({ graceful: false });
});

describe("spike 5: pg-boss on Neon", () => {
  it("uses the direct (unpooled) endpoint", () => {
    expect(new URL(env.DATABASE_URL_JOBS).hostname).not.toContain("-pooler");
  });

  it("sends, works and completes a job", async () => {
    const received = new Promise<{ id: string; data: { n: number } }>((resolve) => {
      void boss.work<{ n: number }>(QUEUE, { pollingIntervalSeconds: 0.5 }, async ([job]) => {
        if (job) resolve({ id: job.id, data: job.data });
      });
    });
    const id = await boss.send(QUEUE, { n: 42 });
    const job = await received;
    expect(job.id).toBe(id);
    expect(job.data.n).toBe(42);
  }, 30_000);

  it("stores cron schedules in Riyadh time", async () => {
    await boss.schedule(QUEUE, "0 2 * * *", null, { tz: "Asia/Riyadh" });
    const schedules = await boss.getSchedules();
    expect(schedules.find((s) => s.name === QUEUE)?.timezone).toBe("Asia/Riyadh");
    await boss.unschedule(QUEUE);
  });

  it("keeps the jobs role inside its own schema", async () => {
    const c = new pg.Client({ connectionString: env.DATABASE_URL_JOBS });
    await c.connect();
    try {
      await expect(c.query("CREATE TABLE public.not_allowed (id int)")).rejects.toThrow(/permission denied/);
      const { rows } = await c.query<{ owner: string }>(
        "SELECT schema_owner AS owner FROM information_schema.schemata WHERE schema_name = 'pgboss'",
      );
      expect(rows[0]?.owner).toBe("dmhr_jobs");
    } finally {
      await c.end();
    }
  });
});
