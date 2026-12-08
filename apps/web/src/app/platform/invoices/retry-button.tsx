"use client";

import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/confirm-action";
import { retryZatcaAction } from "../actions";

export function RetryZatca({ invoiceId }: { invoiceId: string }) {
  const t = useTranslations("platform.invoices");
  return (
    <ConfirmAction
      action={() => retryZatcaAction(invoiceId)}
      trigger={t("retry")}
      title={t("retryTitle")}
      body={t("retryBody")}
      confirm={t("retryConfirm")}
      pending={t("retrying")}
      done={t("retried")}
    />
  );
}
