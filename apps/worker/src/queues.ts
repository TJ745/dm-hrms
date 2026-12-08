// Queue catalogue (API_AND_SERVER_ACTIONS §7). Queues are added with the module that owns them.
export const QUEUES = {
  /** Proves the scheduler and workers are alive. Runs every minute. */
  heartbeat: "system.heartbeat",
} as const;

/** Tenant schedules are evaluated in each tenant's time zone; system jobs use Riyadh time (D3). */
export const SYSTEM_TZ = "Asia/Riyadh";
