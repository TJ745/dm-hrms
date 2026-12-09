"use client";

import { PencilIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { saveDepartmentAction, saveTeamAction } from "../../actions";
import { CodeField, FormDialog, NameFields, type Option, SelectField } from "../../org-ui";

export type DepartmentDefaults = {
  departmentId: string;
  version: number;
  parentId: string | null;
  code: string;
  nameAr: string;
  nameEn: string;
};

/**
 * Add or edit a department. Changing the parent moves it with its sub-departments; the
 * server refuses a parent inside the department itself (MODULES C).
 */
export function DepartmentDialog({
  slug,
  companyId,
  parents,
  department,
  parentId,
  triggerLabel,
  next,
}: {
  slug: string;
  companyId: string;
  parents: Option[];
  department?: DepartmentDefaults;
  /** For "add a sub-department": the parent, preselected. */
  parentId?: string;
  triggerLabel?: string;
  next?: "setup";
}) {
  const t = useTranslations("organization.department");
  return (
    <FormDialog
      action={saveDepartmentAction.bind(null, slug)}
      trigger={
        <>
          {department ? <PencilIcon aria-hidden /> : <PlusIcon aria-hidden />}
          {triggerLabel ?? (department ? t("edit") : t("add"))}
        </>
      }
      triggerVariant={department || parentId ? "ghost" : "default"}
      triggerSize={department || parentId ? "sm" : "default"}
      title={department ? t("editTitle") : t("addTitle")}
      submit={department ? t("save") : t("create")}
      pending={t("saving")}
      done={department ? t("saved") : t("created")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="companyId" value={companyId} />
          {next ? <input type="hidden" name="next" value={next} /> : null}
          {department ? (
            <>
              <input type="hidden" name="departmentId" value={department.departmentId} />
              <input type="hidden" name="expectedVersion" value={department.version} />
            </>
          ) : null}
          <CodeField errors={errors} defaultValue={department?.code} />
          <NameFields errors={errors} defaults={department} />
          <SelectField
            name="parentId"
            label={t("parent")}
            noneLabel={t("topLevel")}
            options={parents}
            defaultValue={department?.parentId ?? parentId ?? ""}
            errors={errors("parentId")}
          />
        </>
      )}
    </FormDialog>
  );
}

export function TeamDialog({
  slug,
  departmentId,
  team,
}: {
  slug: string;
  departmentId: string;
  team?: { id: string; nameAr: string; nameEn: string };
}) {
  const t = useTranslations("organization.team");
  return (
    <FormDialog
      action={saveTeamAction.bind(null, slug)}
      trigger={
        <>
          {team ? <PencilIcon aria-hidden /> : <PlusIcon aria-hidden />}
          {team ? t("edit") : t("add")}
        </>
      }
      triggerVariant="ghost"
      triggerSize="sm"
      title={team ? t("editTitle") : t("addTitle")}
      submit={team ? t("save") : t("create")}
      pending={t("saving")}
      done={team ? t("saved") : t("created")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="departmentId" value={departmentId} />
          {team ? <input type="hidden" name="teamId" value={team.id} /> : null}
          <NameFields errors={errors} defaults={team} />
        </>
      )}
    </FormDialog>
  );
}
