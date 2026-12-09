"use client";

import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Label } from "@dmhr/ui/components/label";
import { CircleAlertIcon, Loader2Icon, MailIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { TextField } from "@/components/form";
import { SelectField } from "../../organization/org-ui";
import {
  confirmPhotoAction,
  inviteEmployeeAction,
  requestPhotoUploadAction,
  retireIdentityAction,
  saveBankAccountAction,
  saveIdentityAction,
  updateProfileAction,
} from "../actions";
import { type ProfileDefaults, ProfileFields } from "../employee-fields";
import { ActionDialog, DateField, ExpiryFields } from "../form-kit";

const IDENTITY_TYPES = ["national_id", "iqama", "passport", "border_number", "visa"] as const;

export function EditProfileDialog({
  slug,
  employeeId,
  version,
  defaults,
}: {
  slug: string;
  employeeId: string;
  version: number;
  defaults: ProfileDefaults;
}) {
  const t = useTranslations("employees.record");
  return (
    <ActionDialog
      action={updateProfileAction.bind(null, slug)}
      trigger={
        <>
          <PencilIcon aria-hidden />
          {t("edit")}
        </>
      }
      title={t("editTitle")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <input type="hidden" name="expectedVersion" value={version} />
          <ProfileFields errors={errors} defaults={defaults} />
        </>
      )}
    </ActionDialog>
  );
}

/** Adds an identity document, or replaces the current one of its type (the old one is kept as history). */
export function IdentityDialog({
  slug,
  employeeId,
  identity,
}: {
  slug: string;
  employeeId: string;
  identity?: {
    type: string;
    number: string;
    issueDate: string | null;
    expiryDate: string | null;
    expiryHijri: string | null;
  };
}) {
  const t = useTranslations("employees.identity");
  const tf = useTranslations("employees.fields");
  const ti = useTranslations("employees.identityTypes");
  return (
    <ActionDialog
      action={saveIdentityAction.bind(null, slug)}
      trigger={
        identity ? (
          <>
            <PencilIcon aria-hidden />
            {t("renew")}
          </>
        ) : (
          <>
            <PlusIcon aria-hidden />
            {t("add")}
          </>
        )
      }
      triggerVariant={identity ? "ghost" : "outline"}
      title={identity ? t("renewTitle", { type: ti(identity.type) }) : t("addTitle")}
      description={identity ? t("renewHint") : undefined}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          {identity ? (
            <input type="hidden" name="identityType" value={identity.type} />
          ) : (
            <SelectField
              name="identityType"
              label={tf("identityType")}
              required
              options={IDENTITY_TYPES.map((v) => ({ value: v, label: ti(v) }))}
              errors={errors("identityType")}
            />
          )}
          <TextField
            name="identityNumber"
            dir="ltr"
            autoComplete="off"
            required
            label={tf("identityNumber")}
            defaultValue={identity?.number ?? ""}
            errors={errors("identityNumber")}
          />
          <DateField name="issueDate" label={tf("issueDate")} errors={errors("issueDate")} />
          <ExpiryFields errors={errors} />
        </>
      )}
    </ActionDialog>
  );
}

export function RetireIdentityButton({
  slug,
  employeeId,
  identityId,
  type,
}: {
  slug: string;
  employeeId: string;
  identityId: string;
  type: string;
}) {
  const t = useTranslations("employees.identity");
  const ti = useTranslations("employees.identityTypes");
  return (
    <ConfirmAction
      action={() => retireIdentityAction(slug, employeeId, identityId)}
      trigger={t("retire")}
      title={t("retireTitle", { type: ti(type) })}
      body={t("retireBody")}
      confirm={t("retire")}
      pending={t("retiring")}
      done={t("retired")}
      destructive
      variant="ghost"
    />
  );
}

/** A new bank account from a date; the previous one ends the day before (history kept). */
export function BankDialog({ slug, employeeId, today }: { slug: string; employeeId: string; today: string }) {
  const t = useTranslations("employees.bank");
  return (
    <ActionDialog
      action={saveBankAccountAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("add")}
        </>
      }
      title={t("addTitle")}
      description={t("addHint")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <TextField name="bankName" required label={t("bankName")} errors={errors("bankName")} />
          <TextField
            name="iban"
            dir="ltr"
            autoComplete="off"
            required
            label={t("iban")}
            hint={t("ibanHint")}
            placeholder="SA00 0000 0000 0000 0000 0000"
            errors={errors("iban")}
          />
          <TextField name="accountHolder" required label={t("accountHolder")} errors={errors("accountHolder")} />
          <DateField
            name="effectiveFrom"
            label={t("effectiveFrom")}
            required
            defaultValue={today}
            errors={errors("effectiveFrom")}
          />
        </>
      )}
    </ActionDialog>
  );
}

/** Self-service access (D46): the account is linked to this employee and gets the Employee role. */
export function InviteDialog({
  slug,
  employeeId,
  defaultEmail,
}: {
  slug: string;
  employeeId: string;
  defaultEmail: string | null;
}) {
  const t = useTranslations("employees.invite");
  return (
    <ActionDialog
      action={inviteEmployeeAction.bind(null, slug)}
      trigger={
        <>
          <MailIcon aria-hidden />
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
          <TextField
            name="email"
            type="email"
            dir="ltr"
            required
            label={t("email")}
            defaultValue={defaultEmail ?? ""}
            errors={errors("email")}
          />
        </>
      )}
    </ActionDialog>
  );
}

const PHOTO_TYPES = ["image/png", "image/jpeg"];
const PHOTO_MAX = 2 * 1024 * 1024;

/** The employee's photo: PNG or JPG up to 2 MB, straight to private storage, bytes checked on confirm. */
export function PhotoUpload({ slug, employeeId, hasPhoto }: { slug: string; employeeId: string; hasPhoto: boolean }) {
  const t = useTranslations("employees.photo");
  const te = useTranslations();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const upload = (file: File) =>
    start(async () => {
      setError(null);
      if (!PHOTO_TYPES.includes(file.type)) return setError(te("errors.validation.logoType"));
      if (file.size > PHOTO_MAX) return setError(te("errors.validation.logoSize"));
      const requested = await requestPhotoUploadAction(slug, {
        employeeId,
        fileName: file.name.slice(0, 200) || "photo",
        contentType: file.type,
        size: file.size,
      });
      if (!requested.ok) return setError(te(requested.error.messageKey, requested.error.params ?? {}));
      const put = await fetch(requested.data.uploadUrl, {
        method: "PUT",
        body: file,
        headers: { "content-type": file.type },
      }).catch(() => null);
      if (!put?.ok) return setError(t("uploadFailed"));
      const confirmed = await confirmPhotoAction(slug, { employeeId, fileId: requested.data.fileId });
      if (!confirmed.ok) return setError(te(confirmed.error.messageKey, confirmed.error.params ?? {}));
      toast.success(t("uploaded"));
      if (input.current) input.current.value = "";
    });
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{hasPhoto ? t("replace") : t("upload")}</Label>
      <input
        ref={input}
        id={id}
        type="file"
        accept="image/png,image/jpeg"
        disabled={pending}
        aria-describedby={`${id}-hint`}
        className="text-body file:me-3 file:rounded-md file:border file:bg-card file:px-3 file:py-1.5"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) upload(file);
        }}
      />
      <p id={`${id}-hint`} className="text-caption text-muted-foreground">
        {t("hint")}
      </p>
      {pending ? (
        <p className="flex items-center gap-2 text-caption" role="status">
          <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
          {t("uploading")}
        </p>
      ) : null}
      {error ? (
        <Alert variant="destructive" role="alert">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
