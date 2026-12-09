"use client";

import { useTranslations } from "next-intl";
import { TextField } from "@/components/form";
import { saveCompanyAction } from "./actions";
import {
  type Address,
  AddressFields,
  InlineForm,
  NameFields,
  SelectField,
  WorkWeekField,
  timeZoneOptions,
} from "./org-ui";

export type CompanyDefaults = {
  companyId: string;
  version: number;
  nameAr: string;
  nameEn: string;
  crNumber: string;
  vatNumber: string | null;
  address: Address;
  timezone: string;
  workWeek: number[];
  fiscalYearStartMonth: number;
  employeeNumberPrefix: string;
  employeeNumberPadding: number;
  employeeNumberNext: number;
  employeeNumbersLocked: boolean;
};

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/**
 * The company profile (MODULES B): create, edit, or the wizard's first step (`next="setup"`).
 * Once an employee number has been given out the number format is shown but can't change.
 */
export function CompanyForm({ slug, company, next }: { slug: string; company?: CompanyDefaults; next?: "setup" }) {
  const t = useTranslations("organization.company");
  const tf = useTranslations("organization.fields");
  const tm = useTranslations("organization.months");
  const locked = company?.employeeNumbersLocked ?? false;
  return (
    <InlineForm
      action={saveCompanyAction.bind(null, slug)}
      submit={company ? t("save") : t("create")}
      pending={company ? t("saving") : t("creating")}
      done={company ? t("saved") : undefined}
      className="flex max-w-3xl flex-col gap-6"
    >
      {(errors) => (
        <>
          {company ? (
            <>
              <input type="hidden" name="companyId" value={company.companyId} />
              <input type="hidden" name="expectedVersion" value={company.version} />
            </>
          ) : null}
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <NameFields errors={errors} defaults={company} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="crNumber"
              dir="ltr"
              inputMode="numeric"
              required
              label={t("crNumber")}
              hint={t("crNumberHint")}
              defaultValue={company?.crNumber}
              errors={errors("crNumber")}
            />
            <TextField
              name="vatNumber"
              dir="ltr"
              inputMode="numeric"
              label={t("vatNumber")}
              hint={t("vatNumberHint")}
              defaultValue={company?.vatNumber ?? ""}
              errors={errors("vatNumber")}
            />
          </div>
          <AddressFields errors={errors} defaults={company?.address} />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              name="timezone"
              label={t("timezone")}
              options={timeZoneOptions()}
              defaultValue={company?.timezone ?? "Asia/Riyadh"}
              errors={errors("timezone")}
            />
            <SelectField
              name="fiscalYearStartMonth"
              label={t("fiscalYearStart")}
              options={MONTHS.map((m) => ({ value: String(m), label: tm(String(m)) }))}
              defaultValue={String(company?.fiscalYearStartMonth ?? 1)}
              errors={errors("fiscalYearStartMonth")}
            />
          </div>
          <WorkWeekField
            name="workWeek"
            label={t("workWeek")}
            defaults={company?.workWeek ?? [0, 1, 2, 3, 4]}
            errors={errors("workWeek")}
          />
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 font-medium">{t("employeeNumbers")}</legend>
            <p className="text-caption text-muted-foreground">
              {locked ? t("employeeNumbersLocked") : t("employeeNumbersHint")}
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField
                name="employeeNumberPrefix"
                dir="ltr"
                required
                label={t("prefix")}
                defaultValue={company?.employeeNumberPrefix ?? "E"}
                errors={errors("employeeNumberPrefix")}
                readOnly={locked}
              />
              <TextField
                name="employeeNumberPadding"
                dir="ltr"
                inputMode="numeric"
                label={t("padding")}
                hint={t("paddingHint")}
                defaultValue={String(company?.employeeNumberPadding ?? 4)}
                errors={errors("employeeNumberPadding")}
                readOnly={locked}
              />
              <TextField
                name="employeeNumberNext"
                dir="ltr"
                inputMode="numeric"
                label={t("nextNumber")}
                defaultValue={String(company?.employeeNumberNext ?? 1)}
                errors={errors("employeeNumberNext")}
                readOnly={locked}
              />
            </div>
          </fieldset>
          <p className="text-caption text-muted-foreground">{tf("currencyNote")}</p>
        </>
      )}
    </InlineForm>
  );
}
