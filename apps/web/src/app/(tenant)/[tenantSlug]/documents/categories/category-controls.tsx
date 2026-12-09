"use client";

import { PencilIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ConfirmAction } from "@/components/confirm-action";
import { TextField } from "@/components/form";
import { ActionDialog } from "../../employees/form-kit";
import { NameFields, SelectField } from "../../organization/org-ui";
import { saveCategoryAction, setCategoryActiveAction } from "../actions";

export type CategoryDefaults = {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  tracksExpiry: boolean;
  reminderOffsets: number[];
  sensitivity: string;
  appliesTo: string;
  presetCode: string | null;
};

/**
 * A document category (MODULES F): names, whether expiry is tracked and when to remind, who may
 * see it (sensitivity) and whether it is for employees or companies. A preset keeps its code.
 */
export function CategoryDialog({ slug, category }: { slug: string; category?: CategoryDefaults }) {
  const t = useTranslations("documents.categories");
  const ts = useTranslations("documents.sensitivities");
  const [tracks, setTracks] = useState(category?.tracksExpiry ?? false);
  return (
    <ActionDialog
      action={saveCategoryAction.bind(null, slug)}
      trigger={
        category ? (
          <>
            <PencilIcon aria-hidden />
            {t("edit")}
          </>
        ) : (
          <>
            <PlusIcon aria-hidden />
            {t("add")}
          </>
        )
      }
      triggerVariant={category ? "ghost" : "default"}
      triggerSize={category ? "sm" : "default"}
      title={category ? t("editTitle") : t("addTitle")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          {category ? <input type="hidden" name="id" value={category.id} /> : null}
          {category?.presetCode ? (
            <input type="hidden" name="code" value={category.code} />
          ) : (
            <TextField
              name="code"
              dir="ltr"
              required
              label={t("code")}
              hint={t("codeHint")}
              defaultValue={category?.code}
              errors={errors("code")}
              className="sm:max-w-60"
            />
          )}
          <NameFields errors={errors} defaults={category} />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              name="appliesTo"
              label={t("appliesTo")}
              required
              options={[
                { value: "employee", label: t("owners.employee") },
                { value: "company", label: t("owners.company") },
              ]}
              defaultValue={category?.appliesTo ?? "employee"}
              errors={errors("appliesTo")}
            />
            <SelectField
              name="sensitivity"
              label={t("sensitivity")}
              hint={t("sensitivityHint")}
              required
              options={(["normal", "identity", "confidential"] as const).map((v) => ({ value: v, label: ts(v) }))}
              defaultValue={category?.sensitivity ?? "normal"}
              errors={errors("sensitivity")}
            />
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              name="tracksExpiry"
              checked={tracks}
              onChange={(e) => setTracks(e.target.checked)}
              className="size-4 accent-primary"
            />
            {t("tracksExpiry")}
          </label>
          {tracks ? (
            <TextField
              name="reminderOffsets"
              dir="ltr"
              inputMode="numeric"
              label={t("reminderOffsets")}
              hint={t("reminderOffsetsHint")}
              defaultValue={(category?.reminderOffsets.length ? category.reminderOffsets : [60, 30, 7]).join(", ")}
              errors={errors("reminderOffsets")}
              className="sm:max-w-80"
            />
          ) : null}
        </>
      )}
    </ActionDialog>
  );
}

export function CategoryActiveToggle({
  slug,
  id,
  active,
  name,
}: {
  slug: string;
  id: string;
  active: boolean;
  name: string;
}) {
  const t = useTranslations("organization.active");
  return (
    <ConfirmAction
      action={() => setCategoryActiveAction(slug, id, !active)}
      trigger={active ? t("deactivate") : t("reactivate")}
      title={active ? t("deactivateTitle", { name }) : t("reactivateTitle", { name })}
      body={active ? t("deactivateBody") : t("reactivateBody")}
      confirm={active ? t("deactivate") : t("reactivate")}
      pending={active ? t("deactivating") : t("reactivating")}
      done={active ? t("deactivated") : t("reactivated")}
      destructive={active}
      variant="ghost"
    />
  );
}
