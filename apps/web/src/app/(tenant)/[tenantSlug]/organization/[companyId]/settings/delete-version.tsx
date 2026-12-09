"use client";

import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/confirm-action";
import type { FormState } from "@/components/form";

/** Deletes a version that hasn't started yet. */
export function DeleteVersionButton({ action, date }: { action: () => Promise<FormState>; date: string }) {
  const t = useTranslations("organization.settings");
  return (
    <ConfirmAction
      action={action}
      trigger={t("delete")}
      title={t("deleteTitle", { date })}
      body={t("deleteBody")}
      confirm={t("delete")}
      pending={t("deleting")}
      done={t("deleted")}
      destructive
      variant="ghost"
    />
  );
}
