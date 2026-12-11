import "server-only";
import { Badge } from "@dmhr/ui/components/badge";
import { payrollPeriod, uuid } from "@dmhr/validation";
import { getTranslations } from "next-intl/server";
import { todayOf } from "@/server/dal/employees/access";
import type { TenantContext } from "@/server/context";

/** The company the page is about: the one asked for, if offered, else the first. */
export function pickCompany(asked: string | string[] | undefined, companies: { id: string }[]): string {
  return typeof asked === "string" && uuid.safeParse(asked).success && companies.some((c) => c.id === asked)
    ? asked
    : companies[0]!.id;
}

/** The month the page is about (YYYY-MM): the one asked for, else the current month. */
export function pickPeriod(asked: string | string[] | undefined, ctx: TenantContext): string {
  return typeof asked === "string" && payrollPeriod.safeParse(asked).success ? asked : todayOf(ctx).slice(0, 7);
}

const RUN_VARIANT: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  draft: "neutral",
  calculating: "info",
  calculated: "info",
  in_review: "warning",
  approved: "success",
  locked: "success",
  paid: "success",
  stale: "danger",
  reversed: "neutral",
};

export async function RunStatusBadge({ status }: { status: string }) {
  const t = await getTranslations("payroll.statuses");
  return <Badge variant={RUN_VARIANT[status] ?? "neutral"}>{t(status)}</Badge>;
}

const SIMPLE_VARIANT: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  pending: "warning",
  requested: "warning",
  approved: "success",
  applied: "success",
  active: "info",
  settled: "success",
  rejected: "danger",
  cancelled: "neutral",
  due: "neutral",
  deducted: "success",
};

/** A request's status (adjustments, loans, installments): `ns` names the i18n group. */
export async function StatusBadge({ status, ns }: { status: string; ns: string }) {
  const t = await getTranslations(ns);
  return <Badge variant={SIMPLE_VARIANT[status] ?? "neutral"}>{t(status)}</Badge>;
}
