"use client";

import { Button } from "@dmhr/ui/components/button";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";
import { resendVerificationCode, verifyEmail } from "../actions";

export function VerifyEmailForm() {
  const t = useTranslations("auth.verify");
  const [state, action] = useActionState<FormState, FormData>(verifyEmail, null);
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
        hint={t("codeHint")}
        errors={errors("code")}
      />
      <SubmitButton pendingLabel={t("submitting")}>{t("submit")}</SubmitButton>
    </form>
  );
}

export function ResendCode() {
  const t = useTranslations("auth.verify");
  const [state, action, pending] = useActionState<FormState>(resendVerificationCode, null);
  return (
    <form action={action} className="flex flex-col gap-2">
      <p>
        {t("noCode")}{" "}
        <Button type="submit" variant="link" className="h-auto p-0" disabled={pending}>
          {t("resend")}
        </Button>
      </p>
      {state?.ok ? (
        <p role="status" className="text-success">
          {t("resent")}
        </p>
      ) : (
        <FormError state={state} />
      )}
    </form>
  );
}
