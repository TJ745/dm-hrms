"use client";

import { PencilIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { saveBranchAction } from "./actions";
import { type BranchDefaults, BranchFields } from "./branch-fields";
import { FormDialog, type Option } from "./org-ui";

export function BranchDialog({
  slug,
  companyId,
  calendars,
  branch,
}: {
  slug: string;
  companyId: string;
  calendars: Option[];
  branch?: BranchDefaults;
}) {
  const t = useTranslations("organization.branch");
  return (
    <FormDialog
      action={saveBranchAction.bind(null, slug)}
      trigger={
        branch ? (
          <>
            <PencilIcon aria-hidden />
            {t("edit")}
          </>
        ) : (
          <>
            <PlusIcon aria-hidden />
            {t("add")}
          </>
        )
      }
      triggerVariant={branch ? "outline" : "default"}
      title={branch ? t("editTitle") : t("addTitle")}
      submit={branch ? t("save") : t("create")}
      pending={t("saving")}
      done={branch ? t("saved") : t("created")}
      wide
    >
      {(errors) => <BranchFields companyId={companyId} errors={errors} calendars={calendars} branch={branch} />}
    </FormDialog>
  );
}
