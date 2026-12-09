"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { TextField } from "@/components/form";
import { type Address, AddressFields, type Errors, type Option, SelectField } from "../organization/org-ui";
import { DateField, NationalityField } from "./form-kit";

type Named = { id: string; nameAr: string; nameEn: string };

export type ProfileDefaults = {
  firstNameAr: string;
  fatherNameAr: string | null;
  grandfatherNameAr: string | null;
  familyNameAr: string;
  firstNameEn: string;
  fatherNameEn: string | null;
  grandfatherNameEn: string | null;
  familyNameEn: string;
  gender: string;
  birthDate: string | null;
  maritalStatus: string | null;
  nationality: string;
  workEmail: string | null;
  personalEmail: string | null;
  mobile: string | null;
  address: Address;
  siRegisteredOn: string | null;
};

const NAME_PARTS = ["first", "father", "grandfather", "family"] as const;

/** The person (MODULES E): four-part names in both languages, then personal details. */
export function ProfileFields({ errors, defaults }: { errors: Errors; defaults?: ProfileDefaults }) {
  const t = useTranslations("employees.fields");
  const tg = useTranslations("employees.genders");
  const tm = useTranslations("employees.maritalStatuses");
  const d = defaults as Record<string, string | null> | undefined;
  return (
    <>
      {(["Ar", "En"] as const).map((lang) => (
        <fieldset key={lang} className="grid gap-4 sm:grid-cols-4">
          <legend className="mb-2 font-medium">{t(`name${lang}`)}</legend>
          {NAME_PARTS.map((part) => {
            const name = `${part}Name${lang}`;
            return (
              <TextField
                key={name}
                name={name}
                dir={lang === "Ar" ? "rtl" : "ltr"}
                lang={lang === "Ar" ? "ar" : "en"}
                required={part === "first" || part === "family"}
                label={t(`nameParts.${part}`)}
                defaultValue={d?.[name] ?? ""}
                errors={errors(name)}
              />
            );
          })}
        </fieldset>
      ))}
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          name="gender"
          label={t("gender")}
          required
          options={(["male", "female"] as const).map((g) => ({ value: g, label: tg(g) }))}
          defaultValue={defaults?.gender ?? ""}
          errors={errors("gender")}
        />
        <SelectField
          name="maritalStatus"
          label={t("maritalStatus")}
          noneLabel={t("notSet")}
          options={(["single", "married", "divorced", "widowed"] as const).map((m) => ({ value: m, label: tm(m) }))}
          defaultValue={defaults?.maritalStatus ?? ""}
          errors={errors("maritalStatus")}
        />
        <NationalityField errors={errors("nationality")} defaultValue={defaults?.nationality} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <DateField
          name="birthDate"
          label={t("birthDate")}
          defaultValue={defaults?.birthDate}
          errors={errors("birthDate")}
        />
        <TextField
          name="mobile"
          type="tel"
          dir="ltr"
          autoComplete="off"
          label={t("mobile")}
          hint={t("mobileHint")}
          defaultValue={defaults?.mobile ?? ""}
          errors={errors("mobile")}
        />
        <DateField
          name="siRegisteredOn"
          label={t("siRegisteredOn")}
          hint={t("siRegisteredOnHint")}
          defaultValue={defaults?.siRegisteredOn}
          errors={errors("siRegisteredOn")}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="workEmail"
          type="email"
          dir="ltr"
          autoComplete="off"
          label={t("workEmail")}
          defaultValue={defaults?.workEmail ?? ""}
          errors={errors("workEmail")}
        />
        <TextField
          name="personalEmail"
          type="email"
          dir="ltr"
          autoComplete="off"
          label={t("personalEmail")}
          defaultValue={defaults?.personalEmail ?? ""}
          errors={errors("personalEmail")}
        />
      </div>
      <AddressFields errors={errors} defaults={defaults?.address} />
    </>
  );
}

export type PlacementChoices = {
  companies: (Named & { numberPreview: string })[];
  branches: (Named & { companyId: string; code: string })[];
  departments: (Named & { companyId: string; parentId: string | null; code: string })[];
  teams: (Named & { departmentId: string })[];
  positions: (Named & { companyId: string; departmentId: string; code: string })[];
  designations: (Named & { companyId: string; code: string })[];
  grades: (Named & { companyId: string; code: string })[];
  categories: (Named & { companyId: string; code: string })[];
  calendars: (Named & { companyId: string })[];
  managers: { id: string; number: string; nameAr: string; nameEn: string; companyId: string }[];
};

export type PlacementDefaults = {
  companyId: string | null;
  branchId: string | null;
  departmentId: string | null;
  teamId: string | null;
  positionId: string | null;
  designationId: string | null;
  gradeId: string | null;
  employeeCategoryId: string | null;
  managerEmployeeId: string | null;
  employmentType: string;
  workCalendarId: string | null;
};

/**
 * Where the employee works. Choosing a company narrows every other list to it, and choosing a
 * department narrows its teams and positions; the server checks the whole placement again.
 */
export function PlacementFields({
  errors,
  choices,
  defaults,
  excludeManager,
}: {
  errors: Errors;
  choices: PlacementChoices;
  defaults?: PlacementDefaults;
  /** The employee being edited: never their own manager. */
  excludeManager?: string;
}) {
  const t = useTranslations("employees.fields");
  const te = useTranslations("employees.employmentTypes");
  const ar = useLocale() === "ar";
  const label = (n: Named & { code?: string }) => `${ar ? n.nameAr : n.nameEn}${n.code ? ` (${n.code})` : ""}`;
  const opts = (rows: (Named & { code?: string })[]): Option[] => rows.map((r) => ({ value: r.id, label: label(r) }));
  const onlyCompany = choices.companies.length === 1 ? choices.companies[0]!.id : "";
  const [companyId, setCompanyId] = useState(defaults?.companyId ?? onlyCompany);
  const [departmentId, setDepartmentId] = useState(defaults?.departmentId ?? "");
  const inCompany = <T extends { companyId: string }>(rows: T[]) => rows.filter((r) => r.companyId === companyId);
  const keep = (v: string | null | undefined, rows: { id: string }[]) => (v && rows.some((r) => r.id === v) ? v : "");
  const branches = inCompany(choices.branches);
  const departments = inCompany(choices.departments);
  const positions = inCompany(choices.positions).filter((p) => p.departmentId === departmentId);
  const teams = choices.teams.filter((tm) => tm.departmentId === departmentId);
  const managers = inCompany(choices.managers).filter((m) => m.id !== excludeManager);
  const company = choices.companies.find((c) => c.id === companyId);
  // Remount the dependent selects when their parent changes, so a stale choice is never posted.
  const companyKey = `c-${companyId}`;
  const departmentKey = `d-${companyId}-${departmentId}`;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="companyId"
          label={t("company")}
          required
          options={opts(choices.companies)}
          defaultValue={companyId}
          errors={errors("companyId")}
          onChange={(v) => {
            setCompanyId(v);
            setDepartmentId("");
          }}
          hint={company && !defaults ? t("numberPreview", { number: company.numberPreview }) : undefined}
        />
        <SelectField
          key={`branch-${companyKey}`}
          name="branchId"
          label={t("branch")}
          required
          options={opts(branches)}
          defaultValue={keep(defaults?.branchId, branches)}
          errors={errors("branchId")}
        />
        <SelectField
          key={`dept-${companyKey}`}
          name="departmentId"
          label={t("department")}
          required
          options={opts(departments)}
          defaultValue={keep(defaults?.departmentId, departments)}
          errors={errors("departmentId")}
          onChange={setDepartmentId}
        />
        <SelectField
          key={`team-${departmentKey}`}
          name="teamId"
          label={t("team")}
          noneLabel={t("none")}
          options={opts(teams)}
          defaultValue={keep(defaults?.teamId, teams)}
          errors={errors("teamId")}
        />
        <SelectField
          key={`position-${departmentKey}`}
          name="positionId"
          label={t("position")}
          noneLabel={t("none")}
          options={opts(positions)}
          defaultValue={keep(defaults?.positionId, positions)}
          errors={errors("positionId")}
        />
        <SelectField
          key={`designation-${companyKey}`}
          name="designationId"
          label={t("designation")}
          noneLabel={t("none")}
          options={opts(inCompany(choices.designations))}
          defaultValue={keep(defaults?.designationId, inCompany(choices.designations))}
          errors={errors("designationId")}
        />
        <SelectField
          key={`grade-${companyKey}`}
          name="gradeId"
          label={t("grade")}
          noneLabel={t("none")}
          options={opts(inCompany(choices.grades))}
          defaultValue={keep(defaults?.gradeId, inCompany(choices.grades))}
          errors={errors("gradeId")}
        />
        <SelectField
          key={`category-${companyKey}`}
          name="employeeCategoryId"
          label={t("category")}
          noneLabel={t("none")}
          options={opts(inCompany(choices.categories))}
          defaultValue={keep(defaults?.employeeCategoryId, inCompany(choices.categories))}
          errors={errors("employeeCategoryId")}
        />
        <SelectField
          key={`manager-${companyKey}`}
          name="managerEmployeeId"
          label={t("manager")}
          noneLabel={t("none")}
          options={managers.map((m) => ({ value: m.id, label: `${ar ? m.nameAr : m.nameEn} (${m.number})` }))}
          defaultValue={keep(defaults?.managerEmployeeId, managers)}
          errors={errors("managerEmployeeId")}
        />
        <SelectField
          name="employmentType"
          label={t("employmentType")}
          required
          options={(["full_time", "part_time", "temporary"] as const).map((v) => ({ value: v, label: te(v) }))}
          defaultValue={defaults?.employmentType ?? "full_time"}
          errors={errors("employmentType")}
        />
        <SelectField
          key={`calendar-${companyKey}`}
          name="workCalendarId"
          label={t("workCalendar")}
          noneLabel={t("calendarDefault")}
          options={opts(inCompany(choices.calendars))}
          defaultValue={keep(defaults?.workCalendarId, inCompany(choices.calendars))}
          errors={errors("workCalendarId")}
        />
      </div>
    </>
  );
}

export type ContractDefaults = {
  contractType: string;
  contractEndDate: string | null;
  probationDays: number;
  noticeDaysEmployee: number;
  noticeDaysEmployer: number;
};

/** Contract type and terms (CALCULATIONS §10 rows 9–10). */
export function ContractFields({
  errors,
  defaults,
  withProbation = true,
}: {
  errors: Errors;
  defaults?: ContractDefaults;
  withProbation?: boolean;
}) {
  const t = useTranslations("employees.fields");
  const tc = useTranslations("employees.contractTypes");
  const [type, setType] = useState(defaults?.contractType ?? "open_ended");
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <SelectField
        name="contractType"
        label={t("contractType")}
        required
        options={(["open_ended", "fixed_term"] as const).map((v) => ({ value: v, label: tc(v) }))}
        defaultValue={type}
        onChange={setType}
        errors={errors("contractType")}
      />
      {type === "fixed_term" ? (
        <DateField
          name="contractEndDate"
          label={t("contractEndDate")}
          required
          defaultValue={defaults?.contractEndDate}
          errors={errors("contractEndDate")}
        />
      ) : (
        <span />
      )}
      {withProbation ? (
        <TextField
          name="probationDays"
          type="number"
          inputMode="numeric"
          dir="ltr"
          min={0}
          max={180}
          label={t("probationDays")}
          hint={t("probationDaysHint")}
          defaultValue={String(defaults?.probationDays ?? 90)}
          errors={errors("probationDays")}
          className="sm:max-w-60"
        />
      ) : (
        <input type="hidden" name="probationDays" value={String(defaults?.probationDays ?? 0)} />
      )}
      <span />
      <TextField
        name="noticeDaysEmployee"
        type="number"
        inputMode="numeric"
        dir="ltr"
        min={0}
        label={t("noticeDaysEmployee")}
        defaultValue={String(defaults?.noticeDaysEmployee ?? 30)}
        errors={errors("noticeDaysEmployee")}
        className="sm:max-w-60"
      />
      <TextField
        name="noticeDaysEmployer"
        type="number"
        inputMode="numeric"
        dir="ltr"
        min={0}
        label={t("noticeDaysEmployer")}
        defaultValue={String(defaults?.noticeDaysEmployer ?? 60)}
        errors={errors("noticeDaysEmployer")}
        className="sm:max-w-60"
      />
    </div>
  );
}
