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
import { Field } from "@dmhr/ui/components/field";
import { Input } from "@dmhr/ui/components/input";
import { PUNCH_TYPES } from "@dmhr/validation";
import { Loader2Icon, PencilLineIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { FormError, type FormState, TextField, useFieldErrors } from "@/components/form";
import { NoteField } from "../../attendance/attendance-forms";
import { DateField } from "../../employees/form-kit";
import { CheckboxField, SelectField } from "../../organization/org-ui";
import { requestCorrectionUploadAction, submitCorrectionAction } from "./actions";

/** D47: PDF, JPG and PNG up to 20 MB. The server checks the bytes again. */
const TYPES = ["application/pdf", "image/jpeg", "image/png"];
const MAX_BYTES = 20 * 1024 * 1024;
const ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";
const ROWS = 6;

export type PunchDraft = { type: (typeof PUNCH_TYPES)[number]; time: string; nextDay: boolean };

/**
 * The employee asks for a day's punches to be corrected (MODULES G): the punches as they should
 * be, a reason and, if they have one, a supporting file. Approved by the manager, then HR (D51);
 * on approval the day's punches are replaced.
 */
export function CorrectionDialog({
  slug,
  workDate,
  punches,
  max,
  triggerLabel,
}: {
  slug: string;
  workDate?: string;
  punches?: PunchDraft[];
  max: string;
  triggerLabel?: string;
}) {
  const t = useTranslations("me.attendance.correction");
  const tp = useTranslations("attendance.punch");
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const errors = useFieldErrors(state);
  const fileId = useId();
  const drafts: PunchDraft[] =
    punches && punches.length > 0
      ? punches
      : [
          { type: "check_in", time: "", nextDay: false },
          { type: "check_out", time: "", nextDay: false },
        ];
  const types = PUNCH_TYPES.map((p) => ({ value: p, label: tp(p) }));

  const submit = (form: HTMLFormElement) =>
    start(async () => {
      const fd = new FormData(form);
      const events = Array.from({ length: ROWS }, (_, i) => ({
        type: fd.get(`events.${i}.type`),
        time: String(fd.get(`events.${i}.time`) ?? ""),
        nextDay: fd.get(`events.${i}.nextDay`) === "on",
      })).filter((e) => e.time.trim() !== "");
      const file = fd.get("file");
      let attachmentFileId: string | undefined;
      if (file instanceof File && file.size > 0) {
        if (!TYPES.includes(file.type) || file.size > MAX_BYTES) {
          return setState({
            ok: false,
            error: {
              code: "VALIDATION",
              messageKey: "errors.validation.invalid",
              fieldErrors: { file: ["me.attendance.correction.fileRule"] },
            },
          });
        }
        const requested = await requestCorrectionUploadAction(slug, {
          fileName: file.name,
          contentType: file.type,
          size: file.size,
        });
        if (!requested.ok) return setState(requested);
        const put = await fetch(requested.data.uploadUrl, {
          method: "PUT",
          body: file,
          headers: { "content-type": file.type },
        }).catch(() => null);
        if (!put?.ok) return setState({ ok: false, error: { code: "UPLOAD", messageKey: "documents.upload.failed" } });
        attachmentFileId = requested.data.fileId;
      }
      const result = await submitCorrectionAction(slug, {
        workDate: fd.get("workDate"),
        events,
        reason: fd.get("reason"),
        attachmentFileId,
      });
      if (!result.ok) return setState(result);
      setOpen(false);
      setState(null);
      toast.success(result.data.status === "applied" ? t("applied") : t("submitted"));
    });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setState(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <PencilLineIcon aria-hidden />
          {triggerLabel ?? t("trigger")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {open ? (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              submit(e.currentTarget);
            }}
          >
            <FormError state={state} />
            <DateField
              name="workDate"
              label={t("workDate")}
              required
              defaultValue={workDate ?? max}
              max={max}
              errors={errors("workDate")}
            />
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-1 font-medium">{t("punches")}</legend>
              <p className="text-caption text-muted-foreground">{t("punchesHint")}</p>
              {Array.from({ length: ROWS }, (_, i) => {
                const d = drafts[i];
                return (
                  <div key={i} className="flex flex-wrap items-end gap-3">
                    <div className="w-44">
                      <SelectField
                        name={`events.${i}.type`}
                        label={t("type", { n: i + 1 })}
                        options={types}
                        defaultValue={d?.type ?? "check_in"}
                      />
                    </div>
                    <TextField
                      name={`events.${i}.time`}
                      type="time"
                      dir="ltr"
                      label={t("time", { n: i + 1 })}
                      defaultValue={d?.time ?? ""}
                      className="w-36"
                    />
                    <div className="pb-2">
                      <CheckboxField name={`events.${i}.nextDay`} label={t("nextDay")} defaultChecked={d?.nextDay} />
                    </div>
                  </div>
                );
              })}
              {errors("events") ? <p className="text-caption text-danger">{errors("events")!.join(" ")}</p> : null}
            </fieldset>
            <NoteField name="reason" label={t("reason")} required errors={errors("reason")} />
            <Field id={fileId} label={t("file")} hint={t("fileHint")} errors={errors("file")}>
              {(control) => <Input type="file" name="file" accept={ACCEPT} {...control} />}
            </Field>
            <div>
              <Button type="submit" disabled={pending} aria-disabled={pending}>
                {pending ? (
                  <>
                    <Loader2Icon className="animate-spin" aria-hidden />
                    {t("sending")}
                  </>
                ) : (
                  t("submit")
                )}
              </Button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
