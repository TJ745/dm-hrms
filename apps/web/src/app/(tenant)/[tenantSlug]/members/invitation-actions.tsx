"use client";

import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/confirm-action";
import type { FormState } from "@/components/form";

export function InvitationActions({
  resend,
  revoke,
  email,
}: {
  resend: () => Promise<FormState>;
  revoke: () => Promise<FormState>;
  email: string;
}) {
  const t = useTranslations("members.invitation");
  return (
    <div className="flex justify-end gap-2">
      <ConfirmAction
        action={resend}
        trigger={t("resend")}
        title={t("resendTitle")}
        body={t("resendBody", { email })}
        confirm={t("resend")}
        pending={t("resending")}
        done={t("resent")}
      />
      <ConfirmAction
        action={revoke}
        trigger={t("revoke")}
        title={t("revokeTitle")}
        body={t("revokeBody", { email })}
        confirm={t("revoke")}
        pending={t("revoking")}
        done={t("revoked")}
        destructive
        variant="ghost"
      />
    </div>
  );
}
