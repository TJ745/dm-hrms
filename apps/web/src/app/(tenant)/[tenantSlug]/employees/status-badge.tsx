import { Badge } from "@dmhr/ui/components/badge";
import { getTranslations } from "next-intl/server";

const VARIANT = {
  pre_boarding: "info",
  probation: "warning",
  active: "success",
  on_notice: "warning",
  exited: "neutral",
} as const;

/** An employee's status as a pill: the text carries the meaning (DESIGN_SYSTEM §6). */
export async function StatusBadge({ status }: { status: string }) {
  const t = await getTranslations("employees.statuses");
  const variant = VARIANT[status as keyof typeof VARIANT] ?? "neutral";
  return <Badge variant={variant}>{t(status)}</Badge>;
}
