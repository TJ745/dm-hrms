"use client";

import { Checkbox } from "@dmhr/ui/components/checkbox";
import { Label } from "@dmhr/ui/components/label";
import { useTranslations } from "next-intl";
import { saveDraftAction } from "../../actions";
import { ActionForm, InputField } from "../../_components/forms";

export type DraftValue = {
  id: string;
  monthlyPrice: string;
  annualPrice: string;
  features: string[];
  limits: Partial<Record<string, number>>;
};

/** Prices (per active employee, before VAT), features and limits of a draft version (D36, D38). */
export function DraftForm({
  draft,
  features,
  limits,
}: {
  draft: DraftValue;
  features: { code: string; label: string }[];
  limits: { code: string; label: string }[];
}) {
  const t = useTranslations("platform.plans.draftForm");
  return (
    <ActionForm
      action={saveDraftAction}
      hidden={{ planVersionId: draft.id }}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <InputField
          name="monthlyPrice"
          label={t("monthly")}
          hint={t("priceHint")}
          required
          dir="ltr"
          inputMode="decimal"
          defaultValue={draft.monthlyPrice}
        />
        <InputField
          name="annualPrice"
          label={t("annual")}
          hint={t("priceHint")}
          required
          dir="ltr"
          inputMode="decimal"
          defaultValue={draft.annualPrice}
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">{t("features")}</legend>
        <p className="text-caption text-muted-foreground">{t("featuresHint")}</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {features.map((f) => (
            <div key={f.code} className="flex items-center gap-2">
              <Checkbox
                id={`feature-${f.code}`}
                name="features"
                value={f.code}
                defaultChecked={draft.features.includes(f.code)}
              />
              <Label htmlFor={`feature-${f.code}`} className="font-normal">
                {f.label}
              </Label>
            </div>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">{t("limits")}</legend>
        <p className="text-caption text-muted-foreground">{t("limitsHint")}</p>
        <div className="grid gap-4 sm:grid-cols-3">
          {limits.map((l) => (
            <InputField
              key={l.code}
              name={`limit:${l.code}`}
              label={l.label}
              type="number"
              min={0}
              dir="ltr"
              defaultValue={draft.limits[l.code] === undefined ? "" : String(draft.limits[l.code])}
            />
          ))}
        </div>
      </fieldset>
    </ActionForm>
  );
}
