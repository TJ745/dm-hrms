"use client";

import { Button } from "@dmhr/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Field } from "@dmhr/ui/components/field";
import { Label } from "@dmhr/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@dmhr/ui/components/select";
import { Textarea } from "@dmhr/ui/components/textarea";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { FormError, type FormState, SubmitButton, useFieldErrors } from "@/components/form";

type FormAction = (prev: unknown, fd: FormData) => Promise<FormState>;

/** The requester withdraws a request, or sends it back after changes were requested. */
export function InstanceControls({
  instanceId,
  canCancel,
  canResubmit,
  cancel,
  resubmit,
}: {
  instanceId: string;
  canCancel: boolean;
  canResubmit: boolean;
  cancel: FormAction;
  resubmit: FormAction;
}) {
  const t = useTranslations("approvals.requester");
  const [cancelState, cancelAction] = useActionState<FormState, FormData>(cancel, null);
  const [resubmitState, resubmitAction] = useActionState<FormState, FormData>(resubmit, null);
  useEffect(() => {
    if (cancelState?.ok) toast.success(t("cancelled"));
  }, [cancelState, t]);
  useEffect(() => {
    if (resubmitState?.ok) toast.success(t("resubmitted"));
  }, [resubmitState, t]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t("title")}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {canResubmit ? (
          <form action={resubmitAction} className="flex flex-col gap-3">
            <input type="hidden" name="instanceId" value={instanceId} />
            <FormError state={resubmitState} />
            <Field id="resubmit-comment" label={t("comment")}>
              {(control) => <Textarea name="comment" rows={2} maxLength={1000} {...control} />}
            </Field>
            <SubmitButton pendingLabel={t("resubmitting")}>{t("resubmit")}</SubmitButton>
          </form>
        ) : null}
        {canCancel ? (
          <form action={cancelAction} className="flex flex-col gap-3">
            <input type="hidden" name="instanceId" value={instanceId} />
            <FormError state={cancelState} />
            <SubmitButton variant="outline" pendingLabel={t("cancelling")}>
              {t("cancel")}
            </SubmitButton>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** Workflow admins move an open task to someone else, with a reason (MODULES O). */
export function ReassignForm({
  action,
  taskId,
  assigneeName,
  members,
}: {
  action: FormAction;
  taskId: string;
  assigneeName: string;
  members: { id: string; name: string }[];
}) {
  const t = useTranslations("approvals.reassign");
  const [state, formAction] = useActionState<FormState, FormData>(action, null);
  const errors = useFieldErrors(state);
  const [to, setTo] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (state?.ok) toast.success(t("done"));
  }, [state, t]);
  if (!open) {
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        {t("open", { name: assigneeName })}
      </Button>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t("title", { name: assigneeName })}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="flex flex-col gap-3" noValidate>
          <input type="hidden" name="taskId" value={taskId} />
          <FormError state={state} />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`to-${taskId}`}>{t("to")}</Label>
            <Select name="toMembershipId" value={to} onValueChange={setTo}>
              <SelectTrigger
                id={`to-${taskId}`}
                className="w-full"
                aria-invalid={errors("toMembershipId") ? true : undefined}
              >
                <SelectValue placeholder={t("choose")} />
              </SelectTrigger>
              <SelectContent>
                {members.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors("toMembershipId") ? (
              <p className="text-caption text-danger">{errors("toMembershipId")!.join(" ")}</p>
            ) : null}
          </div>
          <Field id={`reason-${taskId}`} label={t("reason")} required errors={errors("comment")}>
            {(control) => <Textarea name="comment" rows={2} maxLength={1000} {...control} />}
          </Field>
          <SubmitButton pendingLabel={t("saving")} disabled={!to}>
            {t("submit")}
          </SubmitButton>
        </form>
      </CardContent>
    </Card>
  );
}
