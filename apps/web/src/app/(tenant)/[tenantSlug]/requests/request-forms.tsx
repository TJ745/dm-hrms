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
import { Textarea } from "@dmhr/ui/components/textarea";
import { HR_REQUEST_FIELD_KINDS, type HrRequestField, type HrRequestFieldKind } from "@dmhr/validation";
import { Loader2Icon, PlusIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError, type FormState, TextField, useFieldErrors } from "@/components/form";
import { ActionDialog, DateField } from "../employees/form-kit";
import { CheckboxField, CodeField, type Errors, NameFields, SelectField } from "../organization/org-ui";
import {
  createHrRequestTypeAction,
  fulfilHrRequestAction,
  requestResponseUploadAction,
  submitHrRequestAction,
  updateHrRequestTypeAction,
  withdrawHrRequestAction,
} from "./actions";

const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const FILE_MAX = 20 * 1024 * 1024;

export type RequestTypeOption = {
  id: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  formSchema: { fields: HrRequestField[] };
};

/** One answer field of a request type's form. */
function AnswerField({ field, errors }: { field: HrRequestField; errors?: string[] }) {
  const ar = useLocale() === "ar";
  const id = useId();
  const label = ar ? field.labelAr : field.labelEn;
  const name = `answers.${field.key}`;
  switch (field.kind) {
    case "textarea":
      return (
        <Field id={id} label={label} errors={errors} required={field.required}>
          {(control) => <Textarea name={name} rows={4} maxLength={2000} {...control} />}
        </Field>
      );
    case "date":
      return <DateField name={name} label={label} required={field.required} errors={errors} />;
    case "number":
      return (
        <TextField name={name} label={label} inputMode="decimal" dir="ltr" required={field.required} errors={errors} />
      );
    case "select":
      return (
        <SelectField
          name={name}
          label={label}
          required={field.required}
          noneLabel={field.required ? undefined : "—"}
          options={(field.options ?? []).map((o) => ({ value: o.value, label: ar ? o.labelAr : o.labelEn }))}
          errors={errors}
        />
      );
    default:
      return <TextField name={name} label={label} required={field.required} maxLength={300} errors={errors} />;
  }
}

/** The employee's request to HR (MODULES M, D66): the type's own form; the server checks it again. */
export function SubmitHrRequestDialog({ slug, types }: { slug: string; types: RequestTypeOption[] }) {
  const t = useTranslations("hrRequests.submit");
  const ar = useLocale() === "ar";
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const errors = useFieldErrors(state);
  const [typeId, setTypeId] = useState(types.length === 1 ? types[0]!.id : "");
  const type = types.find((x) => x.id === typeId) ?? null;
  const submit = (form: HTMLFormElement) =>
    start(async () => {
      const fd = new FormData(form);
      const answers: Record<string, string> = {};
      for (const f of type?.formSchema.fields ?? []) {
        const v = fd.get(`answers.${f.key}`);
        if (typeof v === "string" && v.trim() !== "") answers[f.key] = v;
      }
      const result = await submitHrRequestAction(slug, { typeId, answers });
      setState(result);
      if (result.ok) {
        toast.success(result.data.status === "pending" ? t("submitted") : t("approved"));
        setOpen(false);
        router.refresh();
      }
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
        <Button disabled={types.length === 0}>
          <PlusIcon aria-hidden />
          {t("button")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("hint")}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit(e.currentTarget);
          }}
        >
          <FormError state={state} />
          <SelectField
            name="typeId"
            label={t("type")}
            required
            defaultValue={typeId}
            onChange={(v) => {
              setTypeId(v);
              setState(null);
            }}
            options={types.map((x) => ({ value: x.id, label: ar ? x.nameAr : x.nameEn }))}
            errors={errors("typeId")}
          />
          {type && (ar ? type.descriptionAr : type.descriptionEn) ? (
            <p className="text-muted-foreground">{ar ? type.descriptionAr : type.descriptionEn}</p>
          ) : null}
          {type
            ? type.formSchema.fields.map((f) => (
                <AnswerField key={`${type.id}-${f.key}`} field={f} errors={errors(`answers.${f.key}`)} />
              ))
            : null}
          <div>
            <Button type="submit" disabled={pending || !type}>
              {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
              {pending ? t("sending") : t("send")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function WithdrawHrRequestButton({ slug, requestId }: { slug: string; requestId: string }) {
  const t = useTranslations("hrRequests.detail");
  return (
    <ConfirmAction
      action={() => withdrawHrRequestAction(slug, requestId)}
      trigger={t("withdraw")}
      title={t("withdrawTitle")}
      body={t("withdrawBody")}
      confirm={t("withdraw")}
      pending={t("withdrawing")}
      done={t("withdrawn")}
      destructive
    />
  );
}

/** HR completes an approved request, uploading the response document when the type needs one. */
export function FulfilDialog({
  slug,
  requestId,
  requiresFile,
}: {
  slug: string;
  requestId: string;
  requiresFile: boolean;
}) {
  const t = useTranslations("hrRequests.fulfil");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const errors = useFieldErrors(state);
  const fileId = useId();
  const noteId = useId();
  const submit = (form: HTMLFormElement) =>
    start(async () => {
      const fd = new FormData(form);
      let uploaded: string | undefined;
      const file = fd.get("file");
      if (file instanceof File && file.size > 0) {
        if (!FILE_TYPES.includes(file.type) || file.size > FILE_MAX) {
          setState({
            ok: false,
            error: {
              code: "VALIDATION",
              messageKey: "errors.validation.invalid",
              fieldErrors: { fileId: ["hrRequests.fulfil.fileRule"] },
            },
          });
          return;
        }
        const upload = await requestResponseUploadAction(slug, {
          requestId,
          fileName: file.name.slice(0, 200),
          contentType: file.type,
          size: file.size,
        });
        if (!upload.ok) return setState(upload);
        const put = await fetch(upload.data.uploadUrl, {
          method: "PUT",
          body: file,
          headers: { "Content-Type": file.type },
        }).catch(() => null);
        if (!put?.ok) return setState({ ok: false, error: { code: "UPLOAD", messageKey: "documents.upload.failed" } });
        uploaded = upload.data.fileId;
      }
      const result = await fulfilHrRequestAction(slug, {
        requestId,
        fileId: uploaded,
        note: fd.get("note") || undefined,
      });
      setState(result);
      if (result.ok) {
        toast.success(t("done"));
        setOpen(false);
        router.refresh();
      }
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
        <Button>{t("button")}</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{requiresFile ? t("hintFile") : t("hint")}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit(e.currentTarget);
          }}
        >
          <FormError state={state} />
          <Field id={fileId} label={t("file")} hint={t("fileRule")} errors={errors("fileId")} required={requiresFile}>
            {(control) => <Input type="file" name="file" accept=".pdf,.jpg,.jpeg,.png" {...control} />}
          </Field>
          <Field id={noteId} label={t("note")} errors={errors("note")}>
            {(control) => <Textarea name="note" rows={3} maxLength={1000} {...control} />}
          </Field>
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
              {pending ? t("sending") : t("send")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- Request types (D66) -----------------------------------------------------------------------

export type HrRequestTypeDefaults = RequestTypeOption & {
  code: string;
  requiresResponseFile: boolean;
  active: boolean;
  version: number;
};

type DraftField = {
  uid: number;
  key: string;
  kind: HrRequestFieldKind;
  labelAr: string;
  labelEn: string;
  required: boolean;
  /** Select options, one per line: value | Arabic | English. */
  options: string;
};

const toDraft = (f: HrRequestField, uid: number): DraftField => ({
  uid,
  key: f.key,
  kind: f.kind,
  labelAr: f.labelAr,
  labelEn: f.labelEn,
  required: f.required,
  options: (f.options ?? []).map((o) => `${o.value} | ${o.labelAr} | ${o.labelEn}`).join("\n"),
});

const fromDraft = (d: DraftField) => ({
  key: d.key.trim(),
  kind: d.kind,
  labelAr: d.labelAr.trim(),
  labelEn: d.labelEn.trim(),
  required: d.required,
  ...(d.kind === "select"
    ? {
        options: d.options
          .split("\n")
          .map((line) => line.split("|").map((p) => p.trim()))
          .filter((p) => p[0])
          .map(([value, labelAr, labelEn]) => ({ value, labelAr: labelAr ?? value, labelEn: labelEn ?? value })),
      }
    : {}),
});

/** The form's fields, posted as one JSON value (`formSchema`); the server validates it. */
function FormBuilder({ initial, errors }: { initial: HrRequestField[]; errors: Errors }) {
  const t = useTranslations("hrRequests.types");
  const [fields, setFields] = useState<DraftField[]>(() => initial.map(toDraft));
  const [next, setNext] = useState(initial.length);
  const update = (uid: number, patch: Partial<DraftField>) =>
    setFields((fs) => fs.map((f) => (f.uid === uid ? { ...f, ...patch } : f)));
  const schemaErrors = errors("formSchema");
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 font-medium">{t("fields")}</legend>
      <input type="hidden" name="formSchema" value={JSON.stringify({ fields: fields.map(fromDraft) })} />
      <p className="text-caption text-muted-foreground">{t("fieldsHint")}</p>
      {fields.map((f, i) => (
        <div key={f.uid} className="flex flex-col gap-3 rounded-md border p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <LabeledInput label={t("fieldKey")} value={f.key} dir="ltr" onChange={(v) => update(f.uid, { key: v })} />
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium" htmlFor={`kind-${f.uid}`}>
                {t("fieldKind")}
              </label>
              <select
                id={`kind-${f.uid}`}
                className="h-9 rounded-md border bg-background px-2"
                value={f.kind}
                onChange={(e) => update(f.uid, { kind: e.target.value as HrRequestFieldKind })}
              >
                {HR_REQUEST_FIELD_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kinds.${k}`)}
                  </option>
                ))}
              </select>
            </div>
            <LabeledInput
              label={t("fieldLabelAr")}
              value={f.labelAr}
              dir="rtl"
              onChange={(v) => update(f.uid, { labelAr: v })}
            />
            <LabeledInput
              label={t("fieldLabelEn")}
              value={f.labelEn}
              dir="ltr"
              onChange={(v) => update(f.uid, { labelEn: v })}
            />
          </div>
          {f.kind === "select" ? (
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium" htmlFor={`options-${f.uid}`}>
                {t("fieldOptions")}
              </label>
              <Textarea
                id={`options-${f.uid}`}
                dir="ltr"
                rows={3}
                value={f.options}
                onChange={(e) => update(f.uid, { options: e.target.value })}
              />
              <p className="text-caption text-muted-foreground">{t("fieldOptionsHint")}</p>
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={f.required}
                onChange={(e) => update(f.uid, { required: e.target.checked })}
              />
              {t("fieldRequired")}
            </label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setFields((fs) => fs.filter((x) => x.uid !== f.uid))}
            >
              <Trash2Icon aria-hidden />
              {t("removeField", { n: i + 1 })}
            </Button>
          </div>
        </div>
      ))}
      {schemaErrors ? <p className="text-caption text-danger">{schemaErrors.join(" ")}</p> : null}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={fields.length >= 10}
          onClick={() => {
            setFields((fs) => [
              ...fs,
              { uid: next, key: "", kind: "text", labelAr: "", labelEn: "", required: false, options: "" },
            ]);
            setNext((n) => n + 1);
          }}
        >
          <PlusIcon aria-hidden />
          {t("addField")}
        </Button>
      </div>
    </fieldset>
  );
}

function LabeledInput({
  label,
  value,
  dir,
  onChange,
}: {
  label: string;
  value: string;
  dir: "ltr" | "rtl";
  onChange: (v: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium" htmlFor={id}>
        {label}
      </label>
      <Input id={id} dir={dir} value={value} maxLength={80} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function TypeFields({ errors, d }: { errors: Errors; d?: HrRequestTypeDefaults }) {
  const t = useTranslations("hrRequests.types");
  return (
    <>
      <NameFields errors={errors} defaults={d} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="descriptionAr"
          dir="rtl"
          label={t("descriptionAr")}
          maxLength={500}
          defaultValue={d?.descriptionAr ?? ""}
          errors={errors("descriptionAr")}
        />
        <TextField
          name="descriptionEn"
          dir="ltr"
          label={t("descriptionEn")}
          maxLength={500}
          defaultValue={d?.descriptionEn ?? ""}
          errors={errors("descriptionEn")}
        />
      </div>
      <CheckboxField
        name="requiresResponseFile"
        label={t("requiresFile")}
        hint={t("requiresFileHint")}
        defaultChecked={d?.requiresResponseFile ?? true}
      />
      <FormBuilder initial={d?.formSchema.fields ?? []} errors={errors} />
    </>
  );
}

export function CreateHrRequestTypeDialog({ slug, companyId }: { slug: string; companyId: string }) {
  const t = useTranslations("hrRequests.types");
  return (
    <ActionDialog
      action={createHrRequestTypeAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("add")}
        </>
      }
      triggerVariant="default"
      title={t("addTitle")}
      submit={t("create")}
      pending={t("saving")}
      done={t("created")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="companyId" value={companyId} />
          <CodeField errors={errors} />
          <TypeFields errors={errors} />
        </>
      )}
    </ActionDialog>
  );
}

export function EditHrRequestTypeDialog({
  slug,
  type,
  label,
}: {
  slug: string;
  type: HrRequestTypeDefaults;
  label: string;
}) {
  const t = useTranslations("hrRequests.types");
  return (
    <ActionDialog
      action={updateHrRequestTypeAction.bind(null, slug)}
      trigger={
        <>
          {t("edit")}
          <span className="sr-only"> {label}</span>
        </>
      }
      title={t("editTitle", { name: label })}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="typeId" value={type.id} />
          <input type="hidden" name="expectedVersion" value={type.version} />
          <TypeFields errors={errors} d={type} />
          <CheckboxField name="active" label={t("activeLabel")} defaultChecked={type.active} />
        </>
      )}
    </ActionDialog>
  );
}
