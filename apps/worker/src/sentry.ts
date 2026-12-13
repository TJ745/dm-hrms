import * as Sentry from "@sentry/node";
import type { PgBoss } from "pg-boss";
import type { WorkerEnv } from "./env";
import { SYSTEM_TZ } from "./queues";

/**
 * Error tracking and cron monitors for the worker (D16, D89). Off unless SENTRY_DSN is set.
 * Never sends personal data: no user, request or job payload, only the error and the queue.
 */
let enabled = false;

export function startSentry(env: WorkerEnv): void {
  if (!env.SENTRY_DSN) return;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT,
    tracesSampleRate: 0,
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    beforeSend(event) {
      delete event.user;
      delete event.request;
      return event;
    },
    beforeBreadcrumb: (b) => (b.category === "console" ? null : b),
  });
  enabled = true;
}

export function reportError(message: string, fields: Record<string, unknown>): void {
  if (enabled) Sentry.captureMessage(message, { level: "error", extra: fields });
}

export async function flushSentry(): Promise<void> {
  if (enabled) await Sentry.close(5_000);
}

/** A monitor slug from a queue name: "billing.tick" → "worker-billing-tick". */
export function monitorSlug(queue: string): string {
  return `worker-${queue.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
}

/**
 * Every scheduled queue becomes a Sentry cron monitor: a missed or failed run raises an alert.
 * Wraps boss.schedule (remembers the cron) and boss.work (checks in around each run), so the
 * job modules stay unchanged. Errors in any job are reported too, then rethrown for pg-boss
 * to retry.
 */
export function monitorJobs(boss: PgBoss): void {
  if (!enabled) return;
  const crons = new Map<string, string>();
  const schedule = boss.schedule.bind(boss);
  boss.schedule = (async (name: string, cron: string, ...rest: unknown[]) => {
    crons.set(name, cron);
    return (schedule as (...a: unknown[]) => Promise<void>)(name, cron, ...rest);
  }) as typeof boss.schedule;
  const work = boss.work.bind(boss) as (...a: unknown[]) => Promise<string>;
  boss.work = ((name: string, ...rest: unknown[]) => {
    const handler = rest.pop() as (jobs: unknown[]) => Promise<unknown>;
    const wrapped = async (jobs: unknown[]) => {
      const cron = crons.get(name);
      const run = async () => {
        try {
          return await handler(jobs);
        } catch (error) {
          Sentry.captureException(error, { tags: { queue: name } });
          throw error;
        }
      };
      if (!cron) return run();
      return Sentry.withMonitor(monitorSlug(name), run, {
        schedule: { type: "crontab", value: cron },
        timezone: SYSTEM_TZ,
        checkinMargin: 5,
        maxRuntime: 60,
        failureIssueThreshold: 1,
        recoveryThreshold: 1,
      });
    };
    return work(name, ...rest, wrapped);
  }) as typeof boss.work;
}
