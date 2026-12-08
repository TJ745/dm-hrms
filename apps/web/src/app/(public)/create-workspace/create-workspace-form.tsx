"use client";

import { suggestSlug } from "@dmhr/validation";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";
import { createAnotherWorkspace } from "../workspace-actions";

export function CreateWorkspaceForm() {
  const t = useTranslations("auth.signup");
  const tw = useTranslations("workspaces");
  const [state, action] = useActionState<FormState, FormData>(createAnotherWorkspace, null);
  const errors = useFieldErrors(state);
  const [slug, setSlug] = useState("");
  const [edited, setEdited] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormError state={state} />
      <TextField
        name="workspaceName"
        required
        label={t("workspaceName")}
        hint={t("workspaceNameHint")}
        errors={errors("workspaceName")}
        onChange={(e) => {
          if (!edited) setSlug(suggestSlug(e.currentTarget.value));
        }}
      />
      <TextField
        name="workspaceSlug"
        dir="ltr"
        required
        autoCapitalize="none"
        spellCheck={false}
        label={t("workspaceSlug")}
        hint={t("workspaceSlugHint", { slug: slug || "acme" })}
        value={slug}
        onChange={(e) => {
          setEdited(true);
          setSlug(e.currentTarget.value.toLowerCase());
        }}
        errors={errors("workspaceSlug")}
      />
      <SubmitButton pendingLabel={tw("creating")}>{tw("create")}</SubmitButton>
    </form>
  );
}
