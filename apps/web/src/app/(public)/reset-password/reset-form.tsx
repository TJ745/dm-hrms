"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";
import { requestPasswordReset, resetPassword } from "../actions";

export function RequestResetForm() {
  const t = useTranslations("auth.reset");
  const [state, action] = useActionState<FormState, FormData>(requestPasswordReset, null);
  const errors = useFieldErrors(state);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormError state={state} />
      <TextField
        name="email"
        type="email"
        autoComplete="email"
        dir="ltr"
        required
        label={t("email")}
        errors={errors("email")}
      />
      <SubmitButton pendingLabel={t("sending")}>{t("send")}</SubmitButton>
    </form>
  );
}

export function ResetPasswordForm() {
  const t = useTranslations("auth.reset");
  const [state, action] = useActionState<FormState, FormData>(resetPassword, null);
  const errors = useFieldErrors(state);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormError state={state} />
      <TextField
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        dir="ltr"
        required
        className="max-w-48"
        label={t("code")}
        errors={errors("code")}
      />
      <TextField
        name="password"
        type="password"
        autoComplete="new-password"
        dir="ltr"
        required
        label={t("newPassword")}
        hint={t("passwordHint")}
        errors={errors("password")}
      />
      <TextField
        name="confirmPassword"
        type="password"
        autoComplete="new-password"
        dir="ltr"
        required
        label={t("confirmPassword")}
        errors={errors("confirmPassword")}
      />
      <SubmitButton pendingLabel={t("saving")}>{t("save")}</SubmitButton>
    </form>
  );
}
