"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";
import { signIn } from "../actions";

export function LoginForm({ next }: { next: string }) {
  const t = useTranslations("auth.login");
  const [state, action] = useActionState<FormState, FormData>(signIn, null);
  const errors = useFieldErrors(state);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="next" value={next} />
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
      <TextField
        name="password"
        type="password"
        autoComplete="current-password"
        dir="ltr"
        required
        label={t("password")}
        errors={errors("password")}
      />
      <Link className="text-body text-primary underline-offset-4 hover:underline" href="/reset-password">
        {t("forgot")}
      </Link>
      <SubmitButton pendingLabel={t("submitting")}>{t("submit")}</SubmitButton>
    </form>
  );
}
