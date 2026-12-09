"use client";

import { UserRoundCogIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { setOrgHeadAction } from "../employees/actions";
import { ActionDialog } from "../employees/form-kit";
import { type Option, SelectField } from "./org-ui";

/**
 * Sets or clears a branch's manager, a department's head or a team's lead (D41). Choices are
 * current employees of the company; the server checks that again on saving.
 */
export function HeadDialog({
  slug,
  kind,
  id,
  name,
  currentId,
  choices,
}: {
  slug: string;
  kind: "branch" | "department" | "team";
  id: string;
  name: string;
  currentId: string | null;
  choices: Option[];
}) {
  const t = useTranslations(`organization.heads.${kind}`);
  const tc = useTranslations("organization.heads");
  return (
    <ActionDialog
      action={setOrgHeadAction.bind(null, slug)}
      trigger={
        <>
          <UserRoundCogIcon aria-hidden />
          {t("set")}
        </>
      }
      triggerVariant="ghost"
      title={t("title", { name })}
      description={tc("hint")}
      submit={tc("save")}
      pending={tc("saving")}
      done={tc("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="id" value={id} />
          <SelectField
            name="employeeId"
            label={t("label")}
            noneLabel={tc("none")}
            options={choices}
            defaultValue={currentId ?? ""}
            errors={errors("employeeId")}
          />
        </>
      )}
    </ActionDialog>
  );
}
