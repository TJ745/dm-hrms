"use client";

import { useTranslations } from "next-intl";
import { saveBranchAction, saveDepartmentAction, setSetupDismissedAction } from "../organization/actions";
import { BranchFields } from "../organization/branch-fields";
import { CodeField, InlineForm, NameFields, type Option, SelectField } from "../organization/org-ui";
import { ConfirmAction } from "@/components/confirm-action";

/** The wizard's branch step: add branches one after another; the page lists them. */
export function SetupBranchForm({
  slug,
  companyId,
  calendars,
}: {
  slug: string;
  companyId: string;
  calendars: Option[];
}) {
  const t = useTranslations("setup");
  return (
    <InlineForm
      action={saveBranchAction.bind(null, slug)}
      submit={t("addBranch")}
      pending={t("adding")}
      className="flex max-w-3xl flex-col gap-4"
    >
      {(errors) => (
        <>
          <input type="hidden" name="next" value="setup" />
          <BranchFields companyId={companyId} errors={errors} calendars={calendars} />
        </>
      )}
    </InlineForm>
  );
}

export function SetupDepartmentForm({
  slug,
  companyId,
  parents,
}: {
  slug: string;
  companyId: string;
  parents: Option[];
}) {
  const t = useTranslations("setup");
  const td = useTranslations("organization.department");
  return (
    <InlineForm
      action={saveDepartmentAction.bind(null, slug)}
      submit={t("addDepartment")}
      pending={t("adding")}
      className="flex max-w-3xl flex-col gap-4"
    >
      {(errors) => (
        <>
          <input type="hidden" name="companyId" value={companyId} />
          <input type="hidden" name="next" value="setup" />
          <CodeField errors={errors} />
          <NameFields errors={errors} />
          <SelectField
            name="parentId"
            label={td("parent")}
            noneLabel={td("topLevel")}
            options={parents}
            errors={errors("parentId")}
          />
        </>
      )}
    </InlineForm>
  );
}

/** Hides the home-page checklist (D42); the wizard stays reachable from Organization. */
export function DismissChecklist({ slug, dismissed }: { slug: string; dismissed: boolean }) {
  const t = useTranslations("setup");
  return (
    <ConfirmAction
      action={() => setSetupDismissedAction(slug, !dismissed)}
      trigger={dismissed ? t("restore") : t("dismiss")}
      title={dismissed ? t("restoreTitle") : t("dismissTitle")}
      body={dismissed ? t("restoreBody") : t("dismissBody")}
      confirm={dismissed ? t("restore") : t("dismiss")}
      pending={t("saving")}
      done={dismissed ? t("restored") : t("dismissed")}
      variant="ghost"
    />
  );
}
