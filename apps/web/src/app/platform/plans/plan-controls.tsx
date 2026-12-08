"use client";

import { Button } from "@dmhr/ui/components/button";
import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { createDraftAction, createPlanAction, publishVersionAction, setPlanStatusAction } from "../actions";
import { ActionDialog, InputField } from "../_components/forms";

export function CreatePlanDialog() {
  const t = useTranslations("platform.plans");
  return (
    <ActionDialog
      trigger={t("create")}
      triggerVariant="default"
      title={t("createTitle")}
      description={t("createBody")}
      action={createPlanAction}
      submit={t("createConfirm")}
      pending={t("creating")}
      done={t("created")}
    >
      <InputField name="code" label={t("code")} hint={t("codeHint")} required dir="ltr" />
      <InputField name="nameAr" label={t("nameAr")} required dir="rtl" />
      <InputField name="nameEn" label={t("nameEn")} required dir="ltr" />
    </ActionDialog>
  );
}

/** Opens the plan's draft version, making one from the newest version if there is none. */
export function DraftButton({ planId, label }: { planId: string; label: string }) {
  const tErr = useTranslations();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await createDraftAction(planId);
          if (r && !r.ok) toast.error(tErr(r.error.messageKey));
        })
      }
    >
      {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
      {label}
    </Button>
  );
}

export function PublishButton({ planVersionId }: { planVersionId: string }) {
  const t = useTranslations("platform.plans");
  return (
    <ConfirmAction
      action={() => publishVersionAction(planVersionId)}
      trigger={t("publish")}
      title={t("publishTitle")}
      body={t("publishBody")}
      confirm={t("publishConfirm")}
      pending={t("publishing")}
      done={t("published")}
      variant="default"
    />
  );
}

export function ArchiveButton({ planId, archived }: { planId: string; archived: boolean }) {
  const t = useTranslations("platform.plans");
  return archived ? (
    <ConfirmAction
      action={() => setPlanStatusAction(planId, false)}
      trigger={t("restore")}
      title={t("restoreTitle")}
      body={t("restoreBody")}
      confirm={t("restoreConfirm")}
      pending={t("saving")}
      done={t("restored")}
    />
  ) : (
    <ConfirmAction
      action={() => setPlanStatusAction(planId, true)}
      trigger={t("archive")}
      title={t("archiveTitle")}
      body={t("archiveBody")}
      confirm={t("archiveConfirm")}
      pending={t("saving")}
      done={t("archived")}
      destructive
    />
  );
}
