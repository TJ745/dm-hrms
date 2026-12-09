"use client";

import { PencilIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/confirm-action";
import { TextField } from "@/components/form";
import { CheckboxField } from "../../organization/org-ui";
import { removeContactAction, removeDependantAction, saveContactAction, saveDependantAction } from "../actions";
import { ActionDialog, DateField } from "../form-kit";

const trigger = (editing: boolean, label: string) => (
  <>
    {editing ? <PencilIcon aria-hidden /> : <PlusIcon aria-hidden />}
    {label}
  </>
);

export type ContactDefaults = { id: string; name: string; relationship: string; phone: string; isPrimary: boolean };

export function ContactDialog({
  slug,
  employeeId,
  contact,
}: {
  slug: string;
  employeeId: string;
  contact?: ContactDefaults;
}) {
  const t = useTranslations("employees.family");
  return (
    <ActionDialog
      action={saveContactAction.bind(null, slug)}
      trigger={trigger(!!contact, contact ? t("edit") : t("addContact"))}
      triggerVariant={contact ? "ghost" : "outline"}
      title={contact ? t("editContactTitle") : t("addContactTitle")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          {contact ? <input type="hidden" name="id" value={contact.id} /> : null}
          <TextField name="name" required label={t("name")} defaultValue={contact?.name} errors={errors("name")} />
          <TextField
            name="relationship"
            required
            label={t("relationship")}
            defaultValue={contact?.relationship}
            errors={errors("relationship")}
          />
          <TextField
            name="phone"
            type="tel"
            dir="ltr"
            required
            label={t("phone")}
            defaultValue={contact?.phone}
            errors={errors("phone")}
          />
          <CheckboxField name="isPrimary" label={t("primary")} defaultChecked={contact?.isPrimary} />
        </>
      )}
    </ActionDialog>
  );
}

export type DependantDefaults = {
  id: string;
  nameAr: string;
  nameEn: string;
  relationship: string;
  birthDate: string | null;
  identityNumber: string | null;
};

/** A dependant. The ID number field appears only for members who manage identity data. */
export function DependantDialog({
  slug,
  employeeId,
  dependant,
  withIdentity,
}: {
  slug: string;
  employeeId: string;
  dependant?: DependantDefaults;
  withIdentity: boolean;
}) {
  const t = useTranslations("employees.family");
  return (
    <ActionDialog
      action={saveDependantAction.bind(null, slug)}
      trigger={trigger(!!dependant, dependant ? t("edit") : t("addDependant"))}
      triggerVariant={dependant ? "ghost" : "outline"}
      title={dependant ? t("editDependantTitle") : t("addDependantTitle")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          {dependant ? <input type="hidden" name="id" value={dependant.id} /> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="nameAr"
              dir="rtl"
              lang="ar"
              required
              label={t("nameAr")}
              defaultValue={dependant?.nameAr}
              errors={errors("nameAr")}
            />
            <TextField
              name="nameEn"
              dir="ltr"
              lang="en"
              required
              label={t("nameEn")}
              defaultValue={dependant?.nameEn}
              errors={errors("nameEn")}
            />
          </div>
          <TextField
            name="relationship"
            required
            label={t("relationship")}
            defaultValue={dependant?.relationship}
            errors={errors("relationship")}
          />
          <DateField
            name="birthDate"
            label={t("birthDate")}
            defaultValue={dependant?.birthDate}
            errors={errors("birthDate")}
          />
          {withIdentity ? (
            <TextField
              name="identityNumber"
              dir="ltr"
              autoComplete="off"
              label={t("identityNumber")}
              defaultValue={dependant?.identityNumber ?? ""}
              errors={errors("identityNumber")}
            />
          ) : null}
        </>
      )}
    </ActionDialog>
  );
}

export function RemoveFamilyButton({
  slug,
  employeeId,
  id,
  kind,
  name,
}: {
  slug: string;
  employeeId: string;
  id: string;
  kind: "contact" | "dependant";
  name: string;
}) {
  const t = useTranslations("employees.family");
  return (
    <ConfirmAction
      action={() =>
        kind === "contact" ? removeContactAction(slug, employeeId, id) : removeDependantAction(slug, employeeId, id)
      }
      trigger={t("remove")}
      title={t("removeTitle", { name })}
      body={t("removeBody")}
      confirm={t("remove")}
      pending={t("removing")}
      done={t("removed")}
      destructive
      variant="ghost"
    />
  );
}
