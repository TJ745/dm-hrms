"use client";

import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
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
import { Textarea } from "@dmhr/ui/components/textarea";
import {
  CircleAlertIcon,
  DownloadIcon,
  EyeIcon,
  HistoryIcon,
  Loader2Icon,
  PencilIcon,
  SendIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { FormError, type FormState, TextField, useFieldErrors } from "@/components/form";
import { ActionDialog, DateField, ExpiryFields } from "../employees/form-kit";
import { type Errors, SelectField } from "../organization/org-ui";
import {
  confirmDocumentUploadAction,
  deleteDocumentAction,
  documentLinkAction,
  documentVersionsAction,
  requestDocumentUploadAction,
  requestFromEmployeeAction,
  updateDocumentAction,
} from "./actions";

/** D47: PDF, JPG and PNG up to 20 MB. The server checks the bytes again. */
const TYPES = ["application/pdf", "image/jpeg", "image/png"];
const MAX_BYTES = 20 * 1024 * 1024;
const ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

export type CategoryChoice = {
  id: string;
  nameAr: string;
  nameEn: string;
  tracksExpiry: boolean;
  sensitivity: "normal" | "identity" | "confidential";
};

type Owner = { ownerType: "employee"; employeeId: string } | { ownerType: "company"; companyId: string };

/** Size in KB or MB, in the reader's digits. */
export function useFileSize() {
  const f = useFormatter();
  return (bytes: number) =>
    bytes >= 1024 * 1024
      ? `${f.number(bytes / (1024 * 1024), { maximumFractionDigits: 1 })} MB`
      : `${f.number(Math.max(1, Math.round(bytes / 1024)))} KB`;
}

/**
 * The upload steps shared by a new document and a new version: check the file here, ask the
 * server for a signed URL (permission checked there), send the bytes straight to storage, then
 * confirm (the server checks the bytes and records the version).
 */
function useUpload(slug: string) {
  const t = useTranslations("documents.upload");
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const run = (fields: Record<string, unknown>, file: File | null, onDone: () => void) =>
    start(async () => {
      setState(null);
      const fail = (key: string, field = "file") =>
        setState({ ok: false, error: { code: "VALIDATION", messageKey: key, fieldErrors: { [field]: [key] } } });
      if (!file) return fail("errors.validation.required");
      if (!TYPES.includes(file.type)) return fail("errors.validation.documentType");
      if (file.size > MAX_BYTES) return fail("errors.validation.documentSize");
      const upload = {
        ...fields,
        fileName: file.name.slice(0, 200) || "document",
        contentType: file.type,
        size: file.size,
      };
      const requested = await requestDocumentUploadAction(slug, upload);
      if (!requested.ok) return setState(requested);
      const put = await fetch(requested.data.uploadUrl, {
        method: "PUT",
        body: file,
        headers: { "content-type": file.type },
      }).catch(() => null);
      if (!put?.ok) {
        return setState({ ok: false, error: { code: "UPLOAD", messageKey: "documents.upload.failed" } });
      }
      const confirmed = await confirmDocumentUploadAction(slug, { upload, fileId: requested.data.fileId });
      if (!confirmed.ok) return setState(confirmed);
      toast.success(t("done"));
      onDone();
    });
  return { state, pending, run };
}

function FileField({ errors, hint }: { errors?: string[]; hint: string }) {
  const t = useTranslations("documents.upload");
  const id = useId();
  return (
    <Field id={id} label={t("file")} hint={hint} errors={errors} required>
      {(control) => (
        <input
          type="file"
          name="file"
          accept={ACCEPT}
          className="text-body file:me-3 file:rounded-md file:border file:bg-card file:px-3 file:py-1.5"
          {...control}
        />
      )}
    </Field>
  );
}

function PendingButton({ pending, label, pendingLabel }: { pending: boolean; label: string; pendingLabel: string }) {
  return (
    <Button type="submit" disabled={pending} aria-disabled={pending}>
      {pending ? (
        <>
          <Loader2Icon className="animate-spin" aria-hidden />
          {pendingLabel}
        </>
      ) : (
        label
      )}
    </Button>
  );
}

/** The document's details: category, title, number, issue and expiry (either calendar). */
function DetailFields({
  errors,
  categories,
  defaults,
}: {
  errors: Errors;
  categories: CategoryChoice[];
  defaults?: {
    categoryId: string;
    title: string;
    number: string | null;
    issueDate: string | null;
    expiryDate: string | null;
    expiryHijri: string | null;
  };
}) {
  const t = useTranslations("documents.fields");
  const ar = useLocale() === "ar";
  const [categoryId, setCategoryId] = useState(defaults?.categoryId ?? "");
  const category = categories.find((c) => c.id === categoryId);
  return (
    <>
      <SelectField
        name="categoryId"
        label={t("category")}
        required
        options={categories.map((c) => ({ value: c.id, label: ar ? c.nameAr : c.nameEn }))}
        defaultValue={categoryId}
        onChange={setCategoryId}
        errors={errors("categoryId")}
      />
      <TextField name="title" required label={t("title")} defaultValue={defaults?.title} errors={errors("title")} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="number"
          dir="ltr"
          autoComplete="off"
          label={t("number")}
          defaultValue={defaults?.number ?? ""}
          errors={errors("number")}
        />
        <DateField
          name="issueDate"
          label={t("issueDate")}
          defaultValue={defaults?.issueDate}
          errors={errors("issueDate")}
        />
      </div>
      {category?.tracksExpiry ? <ExpiryFields errors={errors} defaults={defaults} /> : null}
    </>
  );
}

/** Upload a new document for an employee or a company. */
export function UploadDialog({
  slug,
  owner,
  categories,
}: {
  slug: string;
  owner: Owner;
  categories: CategoryChoice[];
}) {
  const t = useTranslations("documents.upload");
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <UploadIcon aria-hidden />
          {t("trigger")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {open ? <UploadForm slug={slug} owner={owner} categories={categories} onDone={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function UploadForm({
  slug,
  owner,
  categories,
  onDone,
}: {
  slug: string;
  owner: Owner;
  categories: CategoryChoice[];
  onDone: () => void;
}) {
  const t = useTranslations("documents.upload");
  const { state, pending, run } = useUpload(slug);
  const errors = useFieldErrors(state);
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const file = fd.get("file");
        const fields = Object.fromEntries(
          [...fd.entries()].filter(([k, v]) => k !== "file" && !k.startsWith("__") && typeof v === "string"),
        );
        run({ mode: "new", ...owner, ...fields }, file instanceof File && file.size > 0 ? file : null, onDone);
      }}
    >
      <FormError state={state} />
      <DetailFields errors={errors} categories={categories} />
      <FileField errors={errors("file")} hint={t("fileHint")} />
      <div>
        <PendingButton pending={pending} label={t("submit")} pendingLabel={t("uploading")} />
      </div>
    </form>
  );
}

/**
 * A new version of an existing document, or the file HR asked the employee for. The earlier
 * versions are kept.
 */
export function VersionUploadDialog({
  slug,
  documentId,
  title,
  requested,
}: {
  slug: string;
  documentId: string;
  title: string;
  requested?: boolean;
}) {
  const t = useTranslations("documents.upload");
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant={requested ? "default" : "ghost"}>
          <UploadIcon aria-hidden />
          {requested ? t("fulfil") : t("newVersion")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{requested ? t("fulfilTitle", { title }) : t("newVersionTitle", { title })}</DialogTitle>
          <DialogDescription>{requested ? t("fulfilHint") : t("newVersionHint")}</DialogDescription>
        </DialogHeader>
        {open ? (
          <VersionForm slug={slug} documentId={documentId} requested={requested} onDone={() => setOpen(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function VersionForm({
  slug,
  documentId,
  requested,
  onDone,
}: {
  slug: string;
  documentId: string;
  requested?: boolean;
  onDone: () => void;
}) {
  const t = useTranslations("documents.upload");
  const { state, pending, run } = useUpload(slug);
  const errors = useFieldErrors(state);
  const noteId = useId();
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const file = fd.get("file");
        const note = fd.get("note");
        run(
          { mode: "version", documentId, note: typeof note === "string" && note.trim() ? note : undefined },
          file instanceof File && file.size > 0 ? file : null,
          onDone,
        );
      }}
    >
      <FormError state={state} />
      <FileField errors={errors("file")} hint={t("fileHint")} />
      {requested ? null : (
        <Field id={noteId} label={t("note")} errors={errors("note")}>
          {(control) => <Textarea name="note" rows={2} maxLength={1000} {...control} />}
        </Field>
      )}
      <div>
        <PendingButton pending={pending} label={t("submit")} pendingLabel={t("uploading")} />
      </div>
    </form>
  );
}

/** View (inline) or download through a signed link of at most five minutes; each is audited. */
export function OpenDocumentButtons({
  slug,
  versionId,
  fileName,
}: {
  slug: string;
  versionId: string;
  fileName: string;
}) {
  const t = useTranslations("documents");
  const te = useTranslations();
  const [pending, start] = useTransition();
  const open = (disposition: "inline" | "attachment") =>
    start(async () => {
      // Open the tab first (inside the click) so pop-up blockers allow it, then point it at the link.
      const tab = disposition === "inline" ? window.open("about:blank", "_blank") : null;
      const result = await documentLinkAction(slug, { versionId, disposition });
      if (!result.ok) {
        tab?.close();
        toast.error(te(result.error.messageKey, result.error.params ?? {}));
        return;
      }
      if (tab) {
        tab.opener = null;
        tab.location.href = result.data.url;
      } else {
        window.location.assign(result.data.url);
      }
    });
  return (
    <>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => open("inline")}>
        <EyeIcon aria-hidden />
        <span>{t("view")}</span>
        <span className="sr-only">{fileName}</span>
      </Button>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => open("attachment")}>
        <DownloadIcon aria-hidden />
        <span>{t("download")}</span>
        <span className="sr-only">{fileName}</span>
      </Button>
    </>
  );
}

type Version = {
  id: string;
  version: number;
  note: string | null;
  at: Date;
  fileName: string;
  size: number;
  current: boolean;
};

/** The document's history: every version, each openable on its own. */
export function VersionsDialog({ slug, documentId, title }: { slug: string; documentId: string; title: string }) {
  const t = useTranslations("documents.versions");
  const te = useTranslations();
  const f = useFormatter();
  const size = useFileSize();
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const load = () =>
    start(async () => {
      setError(null);
      const result = await documentVersionsAction(slug, documentId);
      if (result.ok) setVersions(result.data);
      else setError(te(result.error.messageKey, result.error.params ?? {}));
    });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) load();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          <HistoryIcon aria-hidden />
          {t("trigger")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title", { title })}</DialogTitle>
        </DialogHeader>
        {pending ? (
          <p className="flex items-center gap-2" role="status">
            <Loader2Icon className="size-4 animate-spin" aria-hidden />
            {t("loading")}
          </p>
        ) : null}
        {error ? (
          <Alert variant="destructive" role="alert">
            <CircleAlertIcon aria-hidden />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {versions ? (
          <ol className="flex flex-col divide-y rounded-lg border">
            {versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">
                    {t("version", { version: v.version })}
                    {v.current ? <span className="ms-2 text-caption text-success">{t("current")}</span> : null}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    <bdi>{v.fileName}</bdi> · {size(v.size)} ·{" "}
                    {f.dateTime(new Date(v.at), { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" })}
                  </span>
                  {v.note ? <span className="text-caption">{v.note}</span> : null}
                </div>
                <div className="flex gap-1">
                  <OpenDocumentButtons slug={slug} versionId={v.id} fileName={v.fileName} />
                </div>
              </li>
            ))}
          </ol>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function EditDocumentDialog({
  slug,
  categories,
  document,
}: {
  slug: string;
  categories: CategoryChoice[];
  document: {
    id: string;
    version: number;
    categoryId: string;
    title: string;
    number: string | null;
    issueDate: string | null;
    expiryDate: string | null;
    expiryHijri: string | null;
  };
}) {
  const t = useTranslations("documents.edit");
  return (
    <ActionDialog
      action={updateDocumentAction.bind(null, slug)}
      trigger={
        <>
          <PencilIcon aria-hidden />
          {t("trigger")}
        </>
      }
      triggerVariant="ghost"
      title={t("title")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="documentId" value={document.id} />
          <input type="hidden" name="expectedVersion" value={document.version} />
          <DetailFields errors={errors} categories={categories} defaults={document} />
        </>
      )}
    </ActionDialog>
  );
}

/** Soft delete with a reason (MODULES F): the files stay for the audit trail. */
export function DeleteDocumentDialog({ slug, documentId, title }: { slug: string; documentId: string; title: string }) {
  const t = useTranslations("documents.delete");
  const id = useId();
  return (
    <ActionDialog
      action={deleteDocumentAction.bind(null, slug)}
      trigger={
        <>
          <Trash2Icon aria-hidden />
          {t("trigger")}
        </>
      }
      triggerVariant="ghost"
      title={t("title", { title })}
      description={t("description")}
      submit={t("confirm")}
      pending={t("deleting")}
      done={t("deleted")}
      destructive
    >
      {(errors) => (
        <>
          <input type="hidden" name="documentId" value={documentId} />
          <Field id={id} label={t("reason")} errors={errors("reason")} required>
            {(control) => <Textarea name="reason" rows={2} maxLength={500} {...control} />}
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

/** HR asks the employee to upload a document (D46); the employee is told in the app. */
export function RequestDocumentDialog({
  slug,
  employeeId,
  categories,
}: {
  slug: string;
  employeeId: string;
  categories: CategoryChoice[];
}) {
  const t = useTranslations("documents.request");
  const tf = useTranslations("documents.fields");
  const ar = useLocale() === "ar";
  const id = useId();
  return (
    <ActionDialog
      action={requestFromEmployeeAction.bind(null, slug)}
      trigger={
        <>
          <SendIcon aria-hidden />
          {t("trigger")}
        </>
      }
      title={t("title")}
      description={t("description")}
      submit={t("send")}
      pending={t("sending")}
      done={t("sent")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <SelectField
            name="categoryId"
            label={tf("category")}
            required
            options={categories.map((c) => ({ value: c.id, label: ar ? c.nameAr : c.nameEn }))}
            errors={errors("categoryId")}
          />
          <TextField name="title" required label={tf("title")} errors={errors("title")} />
          <Field id={id} label={t("note")} errors={errors("requestNote")}>
            {(control) => <Textarea name="requestNote" rows={3} maxLength={1000} {...control} />}
          </Field>
        </>
      )}
    </ActionDialog>
  );
}
