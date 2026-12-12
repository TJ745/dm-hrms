"use client";

import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/confirm-action";
import { setDefinitionActiveAction } from "./actions";

export function ActiveToggle({ slug, definitionId, active }: { slug: string; definitionId: string; active: boolean }) {
  const t = useTranslations("workflows.detail");
  const key = active ? "deactivate" : "activate";
  return (
    <ConfirmAction
      action={() => setDefinitionActiveAction(slug, definitionId, !active)}
      trigger={t(`${key}.button`)}
      title={t(`${key}.title`)}
      body={t(`${key}.body`)}
      confirm={t(`${key}.button`)}
      pending={t("saving")}
      done={t(`${key}.done`)}
      destructive={active}
    />
  );
}
