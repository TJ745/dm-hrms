"use client";

import { Badge } from "@dmhr/ui/components/badge";
import { Checkbox } from "@dmhr/ui/components/checkbox";
import { Label } from "@dmhr/ui/components/label";
import type { SettingsArea } from "@dmhr/validation";
import { CircleAlertIcon, Loader2Icon } from "lucide-react";
import { Button } from "@dmhr/ui/components/button";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { FormError, type FormState, TextField, useFieldErrors } from "@/components/form";
import { addSettingsVersionAction } from "../../actions";
import { SelectField } from "../../org-ui";
import { SETTINGS_FIELDS } from "./settings-fields";

function readSettings(fd: FormData, area: SettingsArea): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const spec of SETTINGS_FIELDS[area]) {
    const name = `settings.${spec.key}`;
    if (spec.kind === "multi") out[spec.key] = fd.getAll(name);
    else if (spec.kind === "flag") out[spec.key] = fd.get(name) === "on";
    else out[spec.key] = fd.get(name) ?? "";
  }
  return out;
}

/** A new version of one settings area, effective from a date (MODULES B, effective-dated). */
export function SettingsForm({
  slug,
  companyId,
  area,
  today,
  current,
  verify,
}: {
  slug: string;
  companyId: string;
  area: SettingsArea;
  today: string;
  current: Record<string, unknown>;
  verify: readonly string[];
}) {
  const t = useTranslations("organization.settings");
  const id = useId();
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const errors = useFieldErrors(state);
  const label = (key: string) => (
    <>
      {t(`fields.${key}`)}
      {verify.includes(key) ? (
        <Badge variant="warning" className="ms-2">
          {t("verify")}
        </Badge>
      ) : null}
    </>
  );

  return (
    <form
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        start(async () => {
          const result = await addSettingsVersionAction(slug, {
            companyId,
            area,
            effectiveFrom: fd.get("effectiveFrom"),
            settings: readSettings(fd, area),
          });
          setState(result);
          if (result.ok) toast.success(t("saved"));
        });
      }}
    >
      <FormError state={state} />
      <TextField
        name="effectiveFrom"
        type="date"
        dir="ltr"
        required
        min={today}
        defaultValue={today}
        label={t("effectiveFrom")}
        hint={t("effectiveFromHint")}
        errors={errors("effectiveFrom")}
        className="sm:max-w-60"
      />
      <div className="grid gap-5 sm:grid-cols-2">
        {SETTINGS_FIELDS[area].map((spec) => {
          const name = `settings.${spec.key}`;
          const value = current[spec.key];
          const hint = t.has(`hints.${spec.key}`) ? t(`hints.${spec.key}`) : undefined;
          switch (spec.kind) {
            case "enum":
              return (
                <SelectField
                  key={spec.key}
                  name={name}
                  label={t(`fields.${spec.key}`) + (verify.includes(spec.key) ? ` (${t("verify")})` : "")}
                  options={spec.options.map((o) => ({ value: o, label: t(`options.${spec.key}.${o}`) }))}
                  defaultValue={String(value ?? spec.options[0])}
                  hint={hint}
                  errors={errors(name)}
                />
              );
            case "number":
              return (
                <TextField
                  key={spec.key}
                  name={name}
                  type="number"
                  dir="ltr"
                  step={spec.step ?? "1"}
                  label={label(spec.key)}
                  hint={hint}
                  defaultValue={value === null || value === undefined ? "" : String(value)}
                  errors={errors(name)}
                />
              );
            case "flag":
              return (
                <div key={spec.key} className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <Checkbox id={`${id}-${spec.key}`} name={name} defaultChecked={value === true} />
                    <Label htmlFor={`${id}-${spec.key}`} className="font-normal">
                      {label(spec.key)}
                    </Label>
                  </div>
                  {hint ? <p className="ps-6 text-caption text-muted-foreground">{hint}</p> : null}
                </div>
              );
            case "multi": {
              const chosen = Array.isArray(value) ? (value as string[]) : [];
              const fieldErrors = errors(name);
              return (
                <fieldset key={spec.key} className="flex flex-col gap-2 sm:col-span-2">
                  <legend className="mb-1 font-medium">{label(spec.key)}</legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {spec.options.map((o) => (
                      <div key={o} className="flex items-center gap-2">
                        <Checkbox
                          id={`${id}-${spec.key}-${o}`}
                          name={name}
                          value={o}
                          defaultChecked={chosen.includes(o)}
                        />
                        <Label htmlFor={`${id}-${spec.key}-${o}`} className="font-normal">
                          {t(`options.${spec.key}.${o}`)}
                        </Label>
                      </div>
                    ))}
                  </div>
                  {fieldErrors ? (
                    <p className="flex items-start gap-1.5 text-caption text-danger">
                      <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      {fieldErrors.join(" ")}
                    </p>
                  ) : null}
                </fieldset>
              );
            }
          }
        })}
      </div>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? (
            <>
              <Loader2Icon className="animate-spin" aria-hidden />
              {t("saving")}
            </>
          ) : (
            t("save")
          )}
        </Button>
      </div>
    </form>
  );
}
