"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { setPreferenceAction } from "../actions";

/** One channel of one category, saved when changed. Mandatory channels are shown on and locked. */
export function PreferenceToggle({
  slug,
  category,
  channel,
  enabled,
  mandatory,
  label,
}: {
  slug: string;
  category: string;
  channel: "email" | "push";
  enabled: boolean;
  mandatory: boolean;
  label: string;
}) {
  const t = useTranslations("notifications.preferences");
  const router = useRouter();
  const [checked, setChecked] = useState(enabled);
  const [pending, start] = useTransition();
  return (
    <input
      type="checkbox"
      className="size-5 accent-primary"
      aria-label={label}
      checked={checked}
      disabled={mandatory || pending}
      onChange={(e) => {
        const next = e.currentTarget.checked;
        setChecked(next);
        start(async () => {
          const result = await setPreferenceAction(slug, category, channel, next);
          if (result.ok) {
            toast.success(t("saved"));
            router.refresh();
          } else {
            setChecked(!next);
            toast.error(t("failed"));
          }
        });
      }}
    />
  );
}
