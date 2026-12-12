"use client";

import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { CircleCheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError, type FormState, SubmitButton } from "@/components/form";

/** Excel and PDF export buttons: each asks the worker to build the file (D79). */
export function ExportForm({
  action,
  fields,
}: {
  action: (prev: unknown, fd: FormData) => Promise<FormState>;
  fields: Record<string, string | undefined>;
}) {
  const t = useTranslations("reports");
  const [state, formAction] = useActionState(action, null);
  return (
    <div className="flex flex-col gap-2">
      <form action={formAction} className="flex flex-wrap gap-2">
        {Object.entries(fields).map(([k, v]) =>
          v ? <input key={k} type="hidden" name={k} value={v} /> : null,
        )}
        <SubmitButton name="format" value="xlsx" variant="outline" pendingLabel={t("export.pending")}>
          {t("export.excel")}
        </SubmitButton>
        <SubmitButton name="format" value="pdf" variant="outline" pendingLabel={t("export.pending")}>
          {t("export.pdf")}
        </SubmitButton>
      </form>
      <FormError state={state} />
      {state?.ok ? (
        <Alert role="status">
          <CircleCheckIcon aria-hidden />
          <AlertDescription>{t("export.queued")}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
