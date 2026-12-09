"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { TextField } from "@/components/form";
import { SelectField } from "../../organization/org-ui";
import { hireAction } from "../actions";
import { ContractFields, type PlacementChoices, PlacementFields, ProfileFields } from "../employee-fields";
import { ActionForm, DateField, ExpiryFields } from "../form-kit";

const HIRE_IDENTITY_TYPES = ["national_id", "iqama", "passport", "border_number"] as const;

/**
 * Hire (MODULES E, D45): the person, where they work, the contract and, optionally, the main
 * identity document, saved together. Identity fields appear only for members who manage them.
 */
export function HireForm({
  slug,
  choices,
  today,
  withIdentity,
}: {
  slug: string;
  choices: PlacementChoices;
  today: string;
  withIdentity: boolean;
}) {
  const t = useTranslations("employees.hire");
  const tf = useTranslations("employees.fields");
  const ti = useTranslations("employees.identityTypes");
  const [identityType, setIdentityType] = useState("");
  return (
    <ActionForm
      action={hireAction.bind(null, slug)}
      submit={t("submit")}
      pending={t("submitting")}
      className="flex max-w-4xl flex-col gap-8"
    >
      {(errors) => (
        <>
          <section aria-labelledby="hire-job" className="flex flex-col gap-4">
            <h2 id="hire-job" className="text-h3 font-semibold">
              {t("job")}
            </h2>
            <DateField
              name="hireDate"
              label={tf("hireDate")}
              hint={t("hireDateHint")}
              required
              defaultValue={today}
              errors={errors("hireDate")}
            />
            <PlacementFields errors={errors} choices={choices} />
          </section>
          <section aria-labelledby="hire-contract" className="flex flex-col gap-4">
            <h2 id="hire-contract" className="text-h3 font-semibold">
              {t("contract")}
            </h2>
            <ContractFields errors={errors} />
          </section>
          <section aria-labelledby="hire-person" className="flex flex-col gap-4">
            <h2 id="hire-person" className="text-h3 font-semibold">
              {t("person")}
            </h2>
            <ProfileFields errors={errors} />
          </section>
          {withIdentity ? (
            <section aria-labelledby="hire-identity" className="flex flex-col gap-4">
              <div>
                <h2 id="hire-identity" className="text-h3 font-semibold">
                  {t("identity")}
                </h2>
                <p className="text-muted-foreground">{t("identityHint")}</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  name="identityType"
                  label={tf("identityType")}
                  noneLabel={tf("notSet")}
                  options={HIRE_IDENTITY_TYPES.map((v) => ({ value: v, label: ti(v) }))}
                  onChange={setIdentityType}
                  errors={errors("identityType")}
                />
                {identityType ? (
                  <TextField
                    name="identityNumber"
                    dir="ltr"
                    autoComplete="off"
                    required
                    label={tf("identityNumber")}
                    errors={errors("identityNumber")}
                  />
                ) : null}
              </div>
              {identityType ? <ExpiryFields errors={errors} /> : null}
            </section>
          ) : null}
        </>
      )}
    </ActionForm>
  );
}
