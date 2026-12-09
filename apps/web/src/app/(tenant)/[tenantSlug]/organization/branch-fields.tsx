"use client";

import { useTranslations } from "next-intl";
import {
  type Address,
  AddressFields,
  CodeField,
  type Errors,
  NameFields,
  type Option,
  SelectField,
  timeZoneOptions,
} from "./org-ui";

export type BranchDefaults = {
  branchId: string;
  version: number;
  code: string;
  nameAr: string;
  nameEn: string;
  timezone: string | null;
  workCalendarId: string | null;
  address: Address;
};

/** The fields of a branch (MODULES B). Time zone and calendar default to the company's. */
export function BranchFields({
  companyId,
  errors,
  calendars,
  branch,
}: {
  companyId: string;
  errors: Errors;
  calendars: Option[];
  branch?: BranchDefaults;
}) {
  const t = useTranslations("organization.branch");
  return (
    <>
      <input type="hidden" name="companyId" value={companyId} />
      {branch ? (
        <>
          <input type="hidden" name="branchId" value={branch.branchId} />
          <input type="hidden" name="expectedVersion" value={branch.version} />
        </>
      ) : null}
      <CodeField errors={errors} defaultValue={branch?.code} />
      <NameFields errors={errors} defaults={branch} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="timezone"
          label={t("timezone")}
          noneLabel={t("companyTimezone")}
          options={timeZoneOptions()}
          defaultValue={branch?.timezone ?? ""}
          errors={errors("timezone")}
        />
        <SelectField
          name="workCalendarId"
          label={t("calendar")}
          noneLabel={t("defaultCalendar")}
          options={calendars}
          defaultValue={branch?.workCalendarId ?? ""}
          errors={errors("workCalendarId")}
        />
      </div>
      <AddressFields errors={errors} defaults={branch?.address} />
    </>
  );
}
