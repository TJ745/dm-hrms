"use client";

import { PencilIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { TextField } from "@/components/form";
import { saveGradeAction, savePositionAction, saveSimpleOrgAction } from "../../actions";
import { CodeField, FormDialog, NameFields, type Option, SelectField } from "../../org-ui";

const trigger = (editing: boolean, label: string) => (
  <>
    {editing ? <PencilIcon aria-hidden /> : <PlusIcon aria-hidden />}
    {label}
  </>
);

/** Designations (job titles) and employee categories: a code and two names. */
export function SimpleOrgDialog({
  slug,
  companyId,
  kind,
  item,
}: {
  slug: string;
  companyId: string;
  kind: "designation" | "category";
  item?: { id: string; code: string; nameAr: string; nameEn: string };
}) {
  const t = useTranslations(`organization.${kind}`);
  return (
    <FormDialog
      action={saveSimpleOrgAction.bind(null, slug, kind)}
      trigger={trigger(!!item, item ? t("edit") : t("add"))}
      triggerVariant={item ? "ghost" : "outline"}
      triggerSize="sm"
      title={item ? t("editTitle") : t("addTitle")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="companyId" value={companyId} />
          {item ? <input type="hidden" name="id" value={item.id} /> : null}
          <CodeField errors={errors} defaultValue={item?.code} />
          <NameFields errors={errors} defaults={item} />
        </>
      )}
    </FormDialog>
  );
}

export type GradeDefaults = {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  rank: number;
  salaryMin: string | null;
  salaryMax: string | null;
};

/** Grades with an optional salary band: a salary outside it is a warning, never a block (MODULES C). */
export function GradeDialog({ slug, companyId, grade }: { slug: string; companyId: string; grade?: GradeDefaults }) {
  const t = useTranslations("organization.grade");
  return (
    <FormDialog
      action={saveGradeAction.bind(null, slug)}
      trigger={trigger(!!grade, grade ? t("edit") : t("add"))}
      triggerVariant={grade ? "ghost" : "outline"}
      triggerSize="sm"
      title={grade ? t("editTitle") : t("addTitle")}
      description={t("description")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="companyId" value={companyId} />
          {grade ? <input type="hidden" name="gradeId" value={grade.id} /> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <CodeField errors={errors} defaultValue={grade?.code} />
            <TextField
              name="rank"
              type="number"
              dir="ltr"
              required
              label={t("rank")}
              hint={t("rankHint")}
              defaultValue={String(grade?.rank ?? 1)}
              errors={errors("rank")}
            />
          </div>
          <NameFields errors={errors} defaults={grade} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="salaryMin"
              dir="ltr"
              inputMode="decimal"
              label={t("salaryMin")}
              defaultValue={grade?.salaryMin ?? ""}
              errors={errors("salaryMin")}
            />
            <TextField
              name="salaryMax"
              dir="ltr"
              inputMode="decimal"
              label={t("salaryMax")}
              defaultValue={grade?.salaryMax ?? ""}
              errors={errors("salaryMax")}
            />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export type PositionDefaults = {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  departmentId: string;
  designationId: string;
  gradeId: string | null;
  headcount: number;
};

/** A position: a designation in a department, at an optional grade, with a headcount. */
export function PositionDialog({
  slug,
  companyId,
  departments,
  designations,
  grades,
  position,
}: {
  slug: string;
  companyId: string;
  departments: Option[];
  designations: Option[];
  grades: Option[];
  position?: PositionDefaults;
}) {
  const t = useTranslations("organization.position");
  return (
    <FormDialog
      action={savePositionAction.bind(null, slug)}
      trigger={trigger(!!position, position ? t("edit") : t("add"))}
      triggerVariant={position ? "ghost" : "outline"}
      triggerSize="sm"
      title={position ? t("editTitle") : t("addTitle")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="companyId" value={companyId} />
          {position ? <input type="hidden" name="positionId" value={position.id} /> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <CodeField errors={errors} defaultValue={position?.code} />
            <TextField
              name="headcount"
              type="number"
              dir="ltr"
              label={t("headcount")}
              defaultValue={String(position?.headcount ?? 1)}
              errors={errors("headcount")}
            />
          </div>
          <NameFields errors={errors} defaults={position} />
          <div className="grid gap-4 sm:grid-cols-3">
            <SelectField
              name="departmentId"
              label={t("department")}
              options={departments}
              defaultValue={position?.departmentId}
              required
              errors={errors("departmentId")}
            />
            <SelectField
              name="designationId"
              label={t("designation")}
              options={designations}
              defaultValue={position?.designationId}
              required
              errors={errors("designationId")}
            />
            <SelectField
              name="gradeId"
              label={t("grade")}
              noneLabel={t("noGrade")}
              options={grades}
              defaultValue={position?.gradeId ?? ""}
              errors={errors("gradeId")}
            />
          </div>
        </>
      )}
    </FormDialog>
  );
}
