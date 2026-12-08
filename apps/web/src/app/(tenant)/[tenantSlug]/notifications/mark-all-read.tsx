"use client";

import { Button } from "@dmhr/ui/components/button";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import type { FormState } from "@/components/form";

export function MarkAllRead({ action }: { action: () => Promise<FormState> }) {
  const t = useTranslations("notifications");
  const tc = useTranslations();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await action();
          if (r?.ok) toast.success(t("allRead"));
          else if (r) toast.error(tc(r.error.messageKey, r.error.params ?? {}));
        })
      }
    >
      {t("markAllRead")}
    </Button>
  );
}
