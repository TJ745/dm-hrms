"use client";

import { useTranslations } from "next-intl";
import { createTenantAction } from "../../actions";
import { ActionForm, InputField, ReasonField } from "../../_components/forms";

export function CreateTenantForm() {
  const t = useTranslations("platform.createTenant");
  return (
    <ActionForm action={createTenantAction} submit={t("submit")} pending={t("submitting")} done={t("done")}>
      <InputField name="name" label={t("name")} required />
      <InputField name="slug" label={t("slug")} hint={t("slugHint")} required dir="ltr" />
      <InputField
        name="ownerEmail"
        type="email"
        label={t("ownerEmail")}
        hint={t("ownerEmailHint")}
        required
        dir="ltr"
      />
      <ReasonField />
    </ActionForm>
  );
}
