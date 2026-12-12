"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/confirm-action";
import { TextField } from "@/components/form";
import { ActionDialog, DateField } from "../../employees/form-kit";
import { SelectField } from "../../organization/org-ui";
import { createDelegationAction, revokeDelegationAction } from "../actions";

export type DelegationOptions = {
  members: { id: string; name: string }[];
  subjectTypes: { value: string; label: string; sensitive: boolean }[];
  /** Workflow admins may delegate on someone else's behalf. */
  forOthers: boolean;
  today: string;
};

export function CreateDelegationDialog({ slug, options }: { slug: string; options: DelegationOptions }) {
  const t = useTranslations("approvals.delegations");
  const people = options.members.map((m) => ({ value: m.id, label: m.name }));
  return (
    <ActionDialog
      action={createDelegationAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("add")}
        </>
      }
      triggerVariant="default"
      triggerSize="default"
      title={t("addTitle")}
      description={t("addHint")}
      submit={t("create")}
      pending={t("saving")}
      done={t("created")}
      wide
    >
      {(errors) => {
        const typeErrors = errors("subjectTypes");
        return (
          <>
            {options.forOthers ? (
              <SelectField
                name="fromMembershipId"
                label={t("from")}
                hint={t("fromHint")}
                noneLabel={t("myself")}
                options={people}
                errors={errors("fromMembershipId")}
              />
            ) : null}
            <SelectField
              name="toMembershipId"
              label={t("to")}
              required
              options={people}
              errors={errors("toMembershipId")}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <DateField
                name="startDate"
                label={t("startDate")}
                required
                defaultValue={options.today}
                errors={errors("startDate")}
              />
              <DateField name="endDate" label={t("endDate")} required errors={errors("endDate")} />
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-medium">{t("types")}</legend>
              <p className="text-caption text-muted-foreground">{t("typesHint")}</p>
              <div className="grid max-h-56 gap-2 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
                {options.subjectTypes.map((s) => (
                  <label key={s.value} className="flex items-center gap-2">
                    <input type="checkbox" name="subjectTypes" value={s.value} />
                    {s.label}
                    {s.sensitive ? (
                      <span className="text-caption text-muted-foreground">({t("sensitive")})</span>
                    ) : null}
                  </label>
                ))}
              </div>
              {typeErrors ? <p className="text-caption text-danger">{typeErrors.join(" ")}</p> : null}
            </fieldset>
            <TextField name="reason" label={t("reason")} maxLength={500} errors={errors("reason")} />
          </>
        );
      }}
    </ActionDialog>
  );
}

export function RevokeDelegationButton({ slug, delegationId }: { slug: string; delegationId: string }) {
  const t = useTranslations("approvals.delegations");
  return (
    <ConfirmAction
      action={() => revokeDelegationAction(slug, delegationId)}
      trigger={t("revoke")}
      title={t("revokeTitle")}
      body={t("revokeBody")}
      confirm={t("revoke")}
      pending={t("revoking")}
      done={t("revoked")}
      destructive
    />
  );
}
