const DAY = 86_400_000;

/** Automatic retries after a failed renewal, in days after the first failure. */
export const DUNNING_RETRY_DAYS = [1, 3, 5] as const;
/** The past-due grace period (Q12): suspended this many days after the first failure. */
export const GRACE_DAYS = 7;
/** Trial-end reminders, in days before the trial ends (D37). */
export const TRIAL_REMINDER_DAYS = [3, 1] as const;

export type DunningAction = { kind: "retry"; attempt: number } | { kind: "suspend" } | { kind: "wait"; until: Date };

/**
 * What the dunning job should do now for an invoice whose first charge failed
 * at `firstFailedAt`, after `retriesMade` automatic retries.
 */
export function nextDunningAction(firstFailedAt: Date, retriesMade: number, now: Date): DunningAction {
  const suspendAt = new Date(firstFailedAt.getTime() + GRACE_DAYS * DAY);
  if (now >= suspendAt) return { kind: "suspend" };
  const retryDay = DUNNING_RETRY_DAYS[retriesMade];
  if (retryDay === undefined) return { kind: "wait", until: suspendAt };
  const retryAt = new Date(firstFailedAt.getTime() + retryDay * DAY);
  if (now >= retryAt) return { kind: "retry", attempt: retriesMade + 1 };
  return { kind: "wait", until: retryAt };
}

export function graceEndsAt(firstFailedAt: Date): Date {
  return new Date(firstFailedAt.getTime() + GRACE_DAYS * DAY);
}

/**
 * The trial reminder to send now, if any. `sent` lists the reminders already
 * sent (days before the end). When the job runs late and several are due, only
 * the nearest is sent and the others are marked as sent.
 */
export function dueTrialReminder(
  trialEndsAt: Date,
  sent: readonly number[],
  now: Date,
): { send: number; markSent: number[] } | null {
  if (now >= trialEndsAt) return null;
  const due = TRIAL_REMINDER_DAYS.filter((d) => now.getTime() >= trialEndsAt.getTime() - d * DAY && !sent.includes(d));
  if (due.length === 0) return null;
  const send = Math.min(...due);
  return { send, markSent: due };
}
