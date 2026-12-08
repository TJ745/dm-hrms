"use client";

import { Button } from "@dmhr/ui/components/button";
import { Field } from "@dmhr/ui/components/field";
import { Textarea } from "@dmhr/ui/components/textarea";
import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";
import { FormError, type FormState, useFieldErrors } from "@/components/form";

/**
 * Approve, reject or request changes (DESIGN_SYSTEM §8 approvals inbox). The idempotency key
 * is made once per form, so a double submit or a retry can't decide twice.
 */
export function DecisionForm({
  action,
  taskId,
  compact = false,
}: {
  action: (prev: unknown, fd: FormData) => Promise<FormState>;
  taskId: string;
  compact?: boolean;
}) {
  const t = useTranslations("approvals.decide");
  const [state, formAction] = useActionState<FormState, FormData>(action, null);
  const errors = useFieldErrors(state);
  const [key] = useState(() => crypto.randomUUID());
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => {
    if (state?.ok && last) toast.success(t(`done.${last}`));
  }, [state, last, t]);
  return (
    <form
      action={formAction}
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(e) => setLast(((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value ?? null)}
    >
      <input type="hidden" name="taskId" value={taskId} />
      <input type="hidden" name="idempotencyKey" value={key} />
      <FormError state={state} />
      <Field id={`comment-${taskId}`} label={t("comment")} hint={t("commentHint")} errors={errors("comment")}>
        {(control) => <Textarea name="comment" rows={compact ? 2 : 3} maxLength={1000} {...control} />}
      </Field>
      <div className="flex flex-wrap gap-2">
        <DecisionButton value="approved" variant="default" label={t("approve")} pending={t("approving")} />
        <DecisionButton value="rejected" variant="destructive" label={t("reject")} pending={t("rejecting")} />
        <DecisionButton
          value="changes_requested"
          variant="outline"
          label={t("requestChanges")}
          pending={t("sending")}
        />
      </div>
    </form>
  );
}

function DecisionButton({
  value,
  variant,
  label,
  pending,
}: {
  value: string;
  variant: "default" | "destructive" | "outline";
  label: string;
  pending: string;
}) {
  const status = useFormStatus();
  const mine = status.pending && status.data?.get("decision") === value;
  return (
    <Button type="submit" name="decision" value={value} variant={variant} disabled={status.pending}>
      {mine ? (
        <>
          <Loader2Icon className="animate-spin" aria-hidden />
          {pending}
        </>
      ) : (
        label
      )}
    </Button>
  );
}
