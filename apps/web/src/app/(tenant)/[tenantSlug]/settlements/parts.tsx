import "server-only";
import { Badge } from "@dmhr/ui/components/badge";
import { getTranslations } from "next-intl/server";

const VARIANT: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  calculated: "info",
  in_review: "warning",
  approved: "success",
  locked: "success",
  paid: "success",
  reversed: "neutral",
};

export async function SettlementStatusBadge({ status }: { status: string }) {
  const t = await getTranslations("settlements.statuses");
  return <Badge variant={VARIANT[status] ?? "neutral"}>{t(status)}</Badge>;
}

/** A calendar date (YYYY-MM-DD) as a Date at midday UTC, so no display time zone moves its day. */
export const calendarDay = (iso: string) => new Date(`${iso}T12:00:00Z`);
