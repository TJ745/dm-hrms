"use client";

import { Button } from "@dmhr/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@dmhr/ui/components/dialog";
import { CopyIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";

export function CloneRoleDialog({
  action,
  nameAr,
  nameEn,
}: {
  action: (prev: unknown, fd: FormData) => Promise<FormState>;
  nameAr: string;
  nameEn: string;
}) {
  const t = useTranslations("roles.clone");
  const [state, formAction] = useActionState<FormState, FormData>(action, null);
  const errors = useFieldErrors(state);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">
          <CopyIcon aria-hidden />
          {t("open")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form action={formAction} className="flex flex-col gap-4" noValidate>
          <FormError state={state} />
          <TextField
            name="nameAr"
            dir="rtl"
            lang="ar"
            required
            label={t("nameAr")}
            defaultValue={`${nameAr} (نسخة)`}
            errors={errors("nameAr")}
          />
          <TextField
            name="nameEn"
            dir="ltr"
            lang="en"
            required
            label={t("nameEn")}
            defaultValue={`${nameEn} (copy)`}
            errors={errors("nameEn")}
          />
          <SubmitButton pendingLabel={t("cloning")}>{t("submit")}</SubmitButton>
        </form>
      </DialogContent>
    </Dialog>
  );
}
