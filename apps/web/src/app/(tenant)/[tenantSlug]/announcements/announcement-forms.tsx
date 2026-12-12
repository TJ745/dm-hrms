"use client";

import { Button } from "@dmhr/ui/components/button";
import { Field } from "@dmhr/ui/components/field";
import { Textarea } from "@dmhr/ui/components/textarea";
import { AUDIENCE_KINDS, type AudienceKind } from "@dmhr/validation";
import { CheckIcon, PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { TextField } from "@/components/form";
import { ActionDialog } from "../employees/form-kit";
import { CheckboxField, type Errors, SelectField } from "../organization/org-ui";
import {
  acknowledgeAnnouncementAction,
  createAnnouncementAction,
  deleteAnnouncementAction,
  updateAnnouncementAction,
} from "./actions";

type Named = { id: string; nameAr: string; nameEn: string };

export type AudienceOptions = {
  workspace: boolean;
  companies: Named[];
  branches: Named[];
  departments: Named[];
  roles: Named[];
};

export type AnnouncementDefaults = {
  id: string;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  audienceKind: AudienceKind;
  audienceIds: string[];
  /** Riyadh local time, YYYY-MM-DDTHH:mm. */
  publishAt: string;
  expiresAt: string | null;
  requiresAck: boolean;
  version: number;
};

function Body({
  name,
  label,
  dir,
  defaultValue,
  errors,
}: {
  name: string;
  label: string;
  dir: "rtl" | "ltr";
  defaultValue?: string;
  errors?: string[];
}) {
  const id = useId();
  return (
    <Field id={id} label={label} errors={errors} required>
      {(control) => (
        <Textarea name={name} dir={dir} rows={6} maxLength={5000} defaultValue={defaultValue} {...control} />
      )}
    </Field>
  );
}

function Fields({
  errors,
  options,
  d,
  now,
}: {
  errors: Errors;
  options: AudienceOptions;
  d?: AnnouncementDefaults;
  now: string;
}) {
  const t = useTranslations("announcements.form");
  const ar = useLocale() === "ar";
  const kinds = AUDIENCE_KINDS.filter((k) =>
    k === "tenant" || k === "role"
      ? options.workspace
      : (k === "company" ? options.companies : k === "branch" ? options.branches : options.departments).length > 0,
  );
  const [kind, setKind] = useState<AudienceKind>(d?.audienceKind ?? kinds[0] ?? "company");
  const choices =
    kind === "company"
      ? options.companies
      : kind === "branch"
        ? options.branches
        : kind === "department"
          ? options.departments
          : kind === "role"
            ? options.roles
            : [];
  const chosen = new Set(d?.audienceKind === kind ? d.audienceIds : []);
  const idsErrors = errors("audienceIds");
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="titleAr"
          dir="rtl"
          lang="ar"
          required
          maxLength={200}
          label={t("titleAr")}
          defaultValue={d?.titleAr}
          errors={errors("titleAr")}
        />
        <TextField
          name="titleEn"
          dir="ltr"
          lang="en"
          required
          maxLength={200}
          label={t("titleEn")}
          defaultValue={d?.titleEn}
          errors={errors("titleEn")}
        />
      </div>
      <Body name="bodyAr" dir="rtl" label={t("bodyAr")} defaultValue={d?.bodyAr} errors={errors("bodyAr")} />
      <Body name="bodyEn" dir="ltr" label={t("bodyEn")} defaultValue={d?.bodyEn} errors={errors("bodyEn")} />
      <SelectField
        name="audienceKind"
        label={t("audience")}
        required
        defaultValue={kind}
        onChange={(v) => setKind(v as AudienceKind)}
        options={kinds.map((k) => ({ value: k, label: t(`audiences.${k}`) }))}
        errors={errors("audienceKind")}
      />
      {kind !== "tenant" ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">{t(`pick.${kind}`)}</legend>
          <div className="grid max-h-56 gap-2 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
            {choices.map((c) => (
              <label key={`${kind}-${c.id}`} className="flex items-center gap-2">
                <input type="checkbox" name="audienceIds" value={c.id} defaultChecked={chosen.has(c.id)} />
                {ar ? c.nameAr : c.nameEn}
              </label>
            ))}
          </div>
          {idsErrors ? <p className="text-caption text-danger">{idsErrors.join(" ")}</p> : null}
        </fieldset>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="publishAt"
          type="datetime-local"
          dir="ltr"
          required
          label={t("publishAt")}
          hint={t("timeHint")}
          defaultValue={d?.publishAt ?? now}
          errors={errors("publishAt")}
        />
        <TextField
          name="expiresAt"
          type="datetime-local"
          dir="ltr"
          label={t("expiresAt")}
          hint={t("expiresHint")}
          defaultValue={d?.expiresAt ?? ""}
          errors={errors("expiresAt")}
        />
      </div>
      <CheckboxField
        name="requiresAck"
        label={t("requiresAck")}
        hint={t("requiresAckHint")}
        defaultChecked={d?.requiresAck}
      />
    </>
  );
}

export function CreateAnnouncementDialog({
  slug,
  options,
  now,
}: {
  slug: string;
  options: AudienceOptions;
  now: string;
}) {
  const t = useTranslations("announcements.form");
  return (
    <ActionDialog
      action={createAnnouncementAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("add")}
        </>
      }
      triggerVariant="default"
      triggerSize="default"
      title={t("addTitle")}
      submit={t("create")}
      pending={t("saving")}
      done={t("created")}
      wide
    >
      {(errors) => <Fields errors={errors} options={options} now={now} />}
    </ActionDialog>
  );
}

export function EditAnnouncementDialog({
  slug,
  options,
  announcement,
  now,
}: {
  slug: string;
  options: AudienceOptions;
  announcement: AnnouncementDefaults;
  now: string;
}) {
  const t = useTranslations("announcements.form");
  return (
    <ActionDialog
      action={updateAnnouncementAction.bind(null, slug)}
      trigger={t("edit")}
      triggerSize="default"
      title={t("editTitle")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="announcementId" value={announcement.id} />
          <input type="hidden" name="expectedVersion" value={announcement.version} />
          <Fields errors={errors} options={options} d={announcement} now={now} />
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteAnnouncementButton({
  slug,
  announcementId,
  back,
}: {
  slug: string;
  announcementId: string;
  back: string;
}) {
  const t = useTranslations("announcements.form");
  const router = useRouter();
  return (
    <ConfirmAction
      action={async () => {
        const result = await deleteAnnouncementAction(slug, announcementId);
        if (result.ok) router.push(back);
        return result;
      }}
      trigger={t("delete")}
      title={t("deleteTitle")}
      body={t("deleteBody")}
      confirm={t("delete")}
      pending={t("deleting")}
      done={t("deleted")}
      destructive
    />
  );
}

export function AcknowledgeButton({ slug, announcementId }: { slug: string; announcementId: string }) {
  const t = useTranslations("announcements");
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await acknowledgeAnnouncementAction(slug, announcementId);
          if (result.ok) {
            toast.success(t("acknowledged"));
            router.refresh();
          } else toast.error(t("ackFailed"));
        })
      }
    >
      <CheckIcon aria-hidden />
      {t("acknowledge")}
    </Button>
  );
}
