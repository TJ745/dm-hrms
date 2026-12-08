/** Badge variants for tenant statuses: the text carries the meaning, colour only reinforces it. */
export const TENANT_STATUS_VARIANT = {
  pending_verification: "neutral",
  trialing: "info",
  active: "success",
  past_due: "warning",
  suspended: "danger",
  cancelled: "neutral",
  purged: "neutral",
} as const;

export const ZATCA_STATUS_VARIANT = { pending: "neutral", cleared: "success", rejected: "danger" } as const;
