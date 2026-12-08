"use client";

import { Button } from "@dmhr/ui/components/button";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";
import { sendTwoFactorEmail, verifyTwoFactor } from "../actions";

export function TwoFactorForm({ method, next }: { method: "totp" | "email" | "backup"; next: string }) {
  const t = useTranslations("auth.twoFactor");
  const [state, action] = useActionState<FormState, FormData>(verifyTwoFactor, null);
  const errors = useFieldErrors(state);
  return (
    <div className="flex flex-col gap-4">
      {method === "email" ? <SendEmailCode /> : null}
      <form action={action} className="flex flex-col gap-4" noValidate>
        <input type="hidden" name="method" value={method} />
        <input type="hidden" name="next" value={next} />
        <FormError state={state} />
        <TextField
          name="code"
          inputMode={method === "backup" ? "text" : "numeric"}
          autoComplete="one-time-code"
          maxLength={method === "backup" ? 32 : 6}
          dir="ltr"
          required
          autoFocus
          className="max-w-60"
          label={t(`${method}.label`)}
          errors={errors("code")}
        />
        <SubmitButton pendingLabel={t("submitting")}>{t("submit")}</SubmitButton>
      </form>
    </div>
  );
}

function SendEmailCode() {
  const t = useTranslations("auth.twoFactor");
  const [state, action, pending] = useActionState<FormState>(sendTwoFactorEmail, null);
  return (
    <form action={action} className="flex flex-col gap-2">
      <Button type="submit" variant="outline" disabled={pending}>
        {state?.ok ? t("email.resend") : t("email.send")}
      </Button>
      {state?.ok ? (
        <p role="status" className="text-success">
          {t("email.sent")}
        </p>
      ) : (
        <FormError state={state} />
      )}
    </form>
  );
}
