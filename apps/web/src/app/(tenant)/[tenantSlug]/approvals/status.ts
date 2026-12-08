/** Workflow status → status pill variant (DESIGN_SYSTEM §6). */
export const STATUS_VARIANT: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  changes_requested: "info",
  cancelled: "neutral",
};
