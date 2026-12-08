"use client";

import { suggestSlug } from "@dmhr/validation";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";
import { signUp, signUpInvited } from "../actions";

function AccountFields({ errors }: { errors: (name: string) => string[] | undefined }) {
  const t = useTranslations("auth.signup");
  return (
    <>
      <TextField name="name" autoComplete="name" required label={t("name")} errors={errors("name")} />
      <TextField
        name="email"
        type="email"
        autoComplete="email"
        dir="ltr"
        required
        label={t("email")}
        errors={errors("email")}
      />
      <TextField
        name="password"
        type="password"
        autoComplete="new-password"
        dir="ltr"
        required
        label={t("password")}
        hint={t("passwordHint")}
        errors={errors("password")}
      />
    </>
  );
}

export function SignupForm() {
  const t = useTranslations("auth.signup");
  const [state, action] = useActionState<FormState, FormData>(signUp, null);
  const errors = useFieldErrors(state);
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormError state={state} />
      <AccountFields errors={errors} />
      <TextField
        name="workspaceName"
        required
        label={t("workspaceName")}
        hint={t("workspaceNameHint")}
        errors={errors("workspaceName")}
        onChange={(e) => {
          if (!slugEdited) setSlug(suggestSlug(e.currentTarget.value));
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
          setSlugEdited(true);
          setSlug(e.currentTarget.value.toLowerCase());
        }}
        errors={errors("workspaceSlug")}
      />
      <SubmitButton pendingLabel={t("submitting")}>{t("submit")}</SubmitButton>
    </form>
  );
}

export function InvitedSignupForm({ invite }: { invite: string }) {
  const t = useTranslations("auth.signup");
  const [state, action] = useActionState<FormState, FormData>(signUpInvited, null);
  const errors = useFieldErrors(state);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="invite" value={invite} />
      <FormError state={state} />
      <AccountFields errors={errors} />
      <SubmitButton pendingLabel={t("submitting")}>{t("submitInvited")}</SubmitButton>
    </form>
  );
}
