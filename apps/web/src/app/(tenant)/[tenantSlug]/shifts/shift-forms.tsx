"use client";

import { ramadanEstimate } from "@dmhr/business-logic";
import { ROTATION_MAX_DAYS } from "@dmhr/validation";
import { CalendarRangeIcon, MoonStarIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type * as React from "react";
import { useId, useState } from "react";
import { ConfirmAction } from "@/components/confirm-action";
import { TextField } from "@/components/form";
import { Button } from "@dmhr/ui/components/button";
import { NoteField } from "../attendance/attendance-forms";
import { ActionDialog, DateField } from "../employees/form-kit";
import { CheckboxField, CodeField, type Errors, NameFields, type Option, SelectField } from "../organization/org-ui";
import {
  addAttendanceBranchAction,
  addShiftVersionAction,
  assignScheduleAction,
  createShiftAction,
  deleteOverrideAction,
  deleteShiftVersionAction,
  endAssignmentAction,
  removeAttendanceBranchAction,
  saveRotationAction,
  setOverrideAction,
  updateShiftAction,
  withdrawAssignmentAction,
} from "./actions";

type Named = { id: string; nameAr: string; nameEn: string };
type OfCompany = Named & { companyId: string };
export type ShiftChoice = {
  id: string;
  companyId: string;
  code: string;
  nameAr: string;
  nameEn: string;
  active: boolean;
};
export type RotationChoice = ShiftChoice;
type ShiftType = "fixed" | "night" | "split";

function useNames() {
  const ar = useLocale() === "ar";
  return (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);
}

const shiftLabel = (name: (o: Named) => string) => (s: ShiftChoice) => `${s.code} · ${name({ ...s })}`;

// --- Shift times and rules ------------------------------------------------------------------

/**
 * A shift's times and rules (one version): segments by type (fixed and night: one; split: two
 * to four), up to three breaks, and rules that fall back to the company's attendance settings
 * when left empty.
 */
function DefinitionFields({ errors, type }: { errors: Errors; type: ShiftType }) {
  const t = useTranslations("shifts.form");
  const id = useId();
  const segmentRows = type === "split" ? 4 : 1;
  return (
    <>
      <fieldset className="flex flex-col gap-2" aria-describedby={errors("segments") ? `${id}-seg` : undefined}>
        <legend className="mb-1 font-medium">{t("segments")}</legend>
        <p className="text-caption text-muted-foreground">{t(`segmentsHint.${type}`)}</p>
        {Array.from({ length: segmentRows }, (_, i) => (
          <div key={i} className="flex flex-wrap gap-3">
            <TextField
              name={`segments.${i}.start`}
              type="time"
              dir="ltr"
              label={t("start", { n: i + 1 })}
              required={i === 0 || (type === "split" && i === 1)}
              className="w-36"
            />
            <TextField
              name={`segments.${i}.end`}
              type="time"
              dir="ltr"
              label={t("end", { n: i + 1 })}
              required={i === 0 || (type === "split" && i === 1)}
              className="w-36"
            />
          </div>
        ))}
        {errors("segments") ? (
          <p id={`${id}-seg`} className="text-caption text-danger">
            {errors("segments")!.join(" ")}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="flex flex-col gap-2" aria-describedby={errors("breaks") ? `${id}-brk` : undefined}>
        <legend className="mb-1 font-medium">{t("breaks")}</legend>
        <p className="text-caption text-muted-foreground">{t("breaksHint")}</p>
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-wrap items-end gap-3">
            <TextField
              name={`breaks.${i}.minutes`}
              type="number"
              inputMode="numeric"
              dir="ltr"
              min={5}
              max={240}
              label={t("breakMinutes", { n: i + 1 })}
              className="w-36"
            />
            <TextField name={`breaks.${i}.start`} type="time" dir="ltr" label={t("breakStart")} className="w-36" />
            <div className="pb-2">
              <CheckboxField name={`breaks.${i}.paid`} label={t("paid")} />
            </div>
          </div>
        ))}
        {errors("breaks") ? (
          <p id={`${id}-brk`} className="text-caption text-danger">
            {errors("breaks")!.join(" ")}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-medium">{t("rules")}</legend>
        <p className="text-caption text-muted-foreground">{t("rulesHint")}</p>
        <div className="flex flex-wrap gap-3">
          <TextField
            name="graceLateMin"
            type="number"
            inputMode="numeric"
            dir="ltr"
            min={0}
            max={120}
            label={t("graceLate")}
            errors={errors("graceLateMin")}
            className="w-44"
          />
          <TextField
            name="graceEarlyMin"
            type="number"
            inputMode="numeric"
            dir="ltr"
            min={0}
            max={120}
            label={t("graceEarly")}
            errors={errors("graceEarlyMin")}
            className="w-44"
          />
          <TextField
            name="minOvertimeMin"
            type="number"
            inputMode="numeric"
            dir="ltr"
            min={0}
            max={240}
            label={t("minOvertime")}
            errors={errors("minOvertimeMin")}
            className="w-44"
          />
        </div>
        <SelectField
          name="graceMode"
          label={t("graceMode")}
          noneLabel={t("companySetting")}
          options={[
            { value: "threshold", label: t("graceModes.threshold") },
            { value: "deductible", label: t("graceModes.deductible") },
          ]}
          errors={errors("graceMode")}
        />
        <SelectField
          name="earlyCheckinCounts"
          label={t("earlyCheckin")}
          noneLabel={t("companySetting")}
          options={[
            { value: "yes", label: t("yes") },
            { value: "no", label: t("no") },
          ]}
        />
      </fieldset>
    </>
  );
}

export function ShiftCreateDialog({ slug, companies, today }: { slug: string; companies: Named[]; today: string }) {
  const t = useTranslations("shifts.form");
  const name = useNames();
  const [type, setType] = useState<ShiftType>("fixed");
  return (
    <ActionDialog
      action={createShiftAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("create")}
        </>
      }
      triggerVariant="default"
      triggerSize="default"
      title={t("createTitle")}
      description={t("createDescription")}
      submit={t("createSubmit")}
      pending={t("saving")}
      done={t("created")}
      wide
    >
      {(errors) => (
        <>
          <SelectField
            name="companyId"
            label={t("company")}
            required
            options={companies.map((c) => ({ value: c.id, label: name(c) }))}
            defaultValue={companies[0]?.id}
            errors={errors("companyId")}
          />
          <CodeField errors={errors} />
          <NameFields errors={errors} />
          <SelectField
            name="type"
            label={t("type")}
            required
            options={(["fixed", "night", "split"] as const).map((v) => ({ value: v, label: t(`types.${v}`) }))}
            defaultValue={type}
            onChange={(v) => setType(v as ShiftType)}
            errors={errors("type")}
          />
          <DateField
            name="effectiveFrom"
            label={t("effectiveFrom")}
            hint={t("effectiveFromHint")}
            required
            defaultValue={today}
            errors={errors("effectiveFrom")}
          />
          <DefinitionFields errors={errors} type={type} key={type} />
        </>
      )}
    </ActionDialog>
  );
}

/** New times or rules from a date (MODULES H: a change is a new version; past days keep theirs). */
export function ShiftVersionDialog({
  slug,
  shiftId,
  type,
  min,
}: {
  slug: string;
  shiftId: string;
  type: ShiftType;
  min: string;
}) {
  const t = useTranslations("shifts.form");
  return (
    <ActionDialog
      action={addShiftVersionAction.bind(null, slug)}
      trigger={
        <>
          <CalendarRangeIcon aria-hidden />
          {t("newVersion")}
        </>
      }
      triggerVariant="default"
      triggerSize="default"
      title={t("newVersionTitle")}
      description={t("newVersionDescription")}
      submit={t("newVersionSubmit")}
      pending={t("saving")}
      done={t("versionAdded")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="shiftId" value={shiftId} />
          <DateField
            name="effectiveFrom"
            label={t("effectiveFrom")}
            required
            min={min}
            defaultValue={min}
            errors={errors("effectiveFrom")}
          />
          <DefinitionFields errors={errors} type={type} />
        </>
      )}
    </ActionDialog>
  );
}

export function ShiftEditDialog({
  slug,
  shift,
}: {
  slug: string;
  shift: { id: string; version: number; nameAr: string; nameEn: string; active: boolean };
}) {
  const t = useTranslations("shifts.form");
  return (
    <ActionDialog
      action={updateShiftAction.bind(null, slug)}
      trigger={
        <>
          <PencilIcon aria-hidden />
          {t("edit")}
        </>
      }
      title={t("editTitle")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="shiftId" value={shift.id} />
          <input type="hidden" name="expectedVersion" value={shift.version} />
          <NameFields errors={errors} defaults={shift} />
          <CheckboxField name="active" label={t("active")} hint={t("activeHint")} defaultChecked={shift.active} />
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteVersionButton({ slug, versionId, label }: { slug: string; versionId: string; label: string }) {
  const t = useTranslations("shifts.form");
  return (
    <ConfirmAction
      action={() => deleteShiftVersionAction(slug, versionId)}
      trigger={t("deleteVersion")}
      title={t("deleteVersionTitle", { from: label })}
      body={t("deleteVersionBody")}
      confirm={t("deleteVersion")}
      pending={t("deleting")}
      done={t("versionDeleted")}
      destructive
      variant="ghost"
    />
  );
}

// --- Rotation patterns ------------------------------------------------------------------------

export function RotationDialog({
  slug,
  companies,
  shifts,
  rotation,
}: {
  slug: string;
  companies: Named[];
  shifts: ShiftChoice[];
  rotation?: {
    id: string;
    version: number;
    companyId: string;
    code: string;
    nameAr: string;
    nameEn: string;
    days: (string | null)[];
    active: boolean;
    inUse: boolean;
  };
}) {
  const t = useTranslations("shifts.rotations");
  const name = useNames();
  const [companyId, setCompanyId] = useState(rotation?.companyId ?? companies[0]?.id ?? "");
  const [length, setLength] = useState(rotation?.days.length ?? 7);
  const choices = shifts
    .filter((s) => s.companyId === companyId && (s.active || rotation?.days.includes(s.id)))
    .map((s) => ({ value: s.id, label: shiftLabel(name)(s) }));
  const codeOf = new Map(shifts.map((s) => [s.id, s.code]));
  return (
    <ActionDialog
      action={saveRotationAction.bind(null, slug)}
      trigger={
        rotation ? (
          <>
            <PencilIcon aria-hidden />
            {t("edit")}
          </>
        ) : (
          <>
            <PlusIcon aria-hidden />
            {t("create")}
          </>
        )
      }
      triggerVariant={rotation ? "outline" : "default"}
      triggerSize={rotation ? "sm" : "default"}
      title={rotation ? t("editTitle") : t("createTitle")}
      description={t("description")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          {rotation ? (
            <>
              <input type="hidden" name="rotationId" value={rotation.id} />
              <input type="hidden" name="expectedVersion" value={rotation.version} />
              <input type="hidden" name="companyId" value={rotation.companyId} />
            </>
          ) : (
            <SelectField
              name="companyId"
              label={t("company")}
              required
              options={companies.map((c) => ({ value: c.id, label: name(c) }))}
              defaultValue={companyId}
              onChange={setCompanyId}
              errors={errors("companyId")}
            />
          )}
          <CodeField errors={errors} defaultValue={rotation?.code} />
          <NameFields errors={errors} defaults={rotation} />
          {rotation?.inUse ? (
            <p className="rounded-md border border-info-border bg-info-bg p-3 text-info">{t("inUseNote")}</p>
          ) : null}
          {rotation?.inUse ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-medium">{t("days")}</legend>
              {rotation.days.map((d, i) => (
                <input key={i} type="hidden" name="days" value={d ?? ""} />
              ))}
              <ol className="flex flex-wrap gap-1.5">
                {rotation.days.map((d, i) => (
                  <li key={i} className="rounded-md border bg-muted px-2 py-1 text-caption">
                    {t("day", { n: i + 1 })}: <bdi>{d ? (codeOf.get(d) ?? "?") : t("rest")}</bdi>
                  </li>
                ))}
              </ol>
            </fieldset>
          ) : (
            <>
              <TextField
                name="__cycleDays"
                type="number"
                inputMode="numeric"
                dir="ltr"
                min={1}
                max={ROTATION_MAX_DAYS}
                label={t("cycleDays")}
                hint={t("cycleDaysHint", { max: ROTATION_MAX_DAYS })}
                value={length}
                onChange={(e) => setLength(Math.min(ROTATION_MAX_DAYS, Math.max(1, Number(e.target.value) || 1)))}
                className="w-40"
              />
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 font-medium">{t("days")}</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {Array.from({ length }, (_, i) => (
                    <SelectField
                      key={`${companyId}-${i}`}
                      name="days"
                      label={t("day", { n: i + 1 })}
                      noneLabel={t("rest")}
                      options={choices}
                      defaultValue={rotation?.days[i] ?? ""}
                    />
                  ))}
                </div>
                {errors("days") ? <p className="text-caption text-danger">{errors("days")!.join(" ")}</p> : null}
              </fieldset>
            </>
          )}
          {rotation ? (
            <CheckboxField name="active" label={t("active")} defaultChecked={rotation.active} />
          ) : (
            <input type="hidden" name="active" value="on" />
          )}
        </>
      )}
    </ActionDialog>
  );
}

// --- Assigning schedules -----------------------------------------------------------------------

export type AssignOptions = {
  companies: Named[];
  branches: OfCompany[];
  departments: OfCompany[];
  shifts: ShiftChoice[];
  rotations: RotationChoice[];
};

const WEEK = [0, 1, 2, 3, 4, 5, 6] as const;

/**
 * Assigns a schedule (MODULES H): a fixed shift, a weekly pattern or a rotation, to chosen
 * employees or to everyone placed in a branch or department, from a date. A seasonal schedule
 * (Ramadan) overrides the base one for its dates and needs a last day.
 */
export function AssignDialog({
  slug,
  options,
  employees,
  companyId: fixedCompany,
  today,
  trigger,
  triggerVariant = "default",
}: {
  slug: string;
  options: AssignOptions;
  /** Preselected employees (target "employees"); none: a branch or department. */
  employees?: { ids: string[]; label: string };
  companyId?: string;
  today: string;
  trigger: React.ReactNode;
  triggerVariant?: React.ComponentProps<typeof Button>["variant"];
}) {
  const t = useTranslations("shifts.assign");
  const tw = useTranslations("organization.weekdays");
  const name = useNames();
  const people = employees && employees.ids.length > 0 ? employees : null;
  const [target, setTarget] = useState<"employees" | "branch" | "department">(people ? "employees" : "branch");
  const [companyId, setCompanyId] = useState(fixedCompany ?? options.companies[0]?.id ?? "");
  const [layer, setLayer] = useState<"base" | "seasonal">("base");
  const [kind, setKind] = useState<"fixed_shift" | "weekly" | "rotation">("fixed_shift");
  const [from, setFrom] = useState(today);
  const [lastDay, setLastDay] = useState("");
  const [ramadanNote, setRamadanNote] = useState<string | null>(null);
  const ofCompany = <T extends { companyId: string }>(list: T[]) => list.filter((x) => x.companyId === companyId);
  const shiftOptions: Option[] = ofCompany(options.shifts)
    .filter((s) => s.active)
    .map((s) => ({ value: s.id, label: shiftLabel(name)(s) }));
  const rotationOptions: Option[] = ofCompany(options.rotations)
    .filter((r) => r.active)
    .map((r) => ({ value: r.id, label: shiftLabel(name)(r) }));
  const fillRamadan = () => {
    const year = Number((from || today).slice(0, 4));
    const range = [...ramadanEstimate(year), ...ramadanEstimate(year + 1)].find((r) => r.to >= today);
    if (!range) return;
    setFrom(range.from);
    setLastDay(range.to);
    setRamadanNote(t("ramadanFilled"));
  };
  return (
    <ActionDialog
      action={assignScheduleAction.bind(null, slug)}
      trigger={trigger}
      triggerVariant={triggerVariant}
      triggerSize="default"
      title={t("title")}
      description={t("description")}
      submit={t("submit")}
      pending={t("saving")}
      done={t("done")}
      wide
    >
      {(errors) => (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">{t("who")}</legend>
            <div className="flex flex-wrap gap-4" role="radiogroup">
              {(people ? (["employees", "branch", "department"] as const) : (["branch", "department"] as const)).map(
                (v) => (
                  <label key={v} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="target"
                      value={v}
                      checked={target === v}
                      onChange={() => setTarget(v)}
                      className="size-4 accent-primary"
                    />
                    {v === "employees" ? people!.label : t(`targets.${v}`)}
                  </label>
                ),
              )}
            </div>
            {errors("employeeIds") ? (
              <p className="text-caption text-danger">{errors("employeeIds")!.join(" ")}</p>
            ) : null}
          </fieldset>
          {target === "employees"
            ? people!.ids.map((id) => <input key={id} type="hidden" name="employeeIds" value={id} />)
            : null}
          {fixedCompany ? (
            <input type="hidden" name="companyId" value={fixedCompany} />
          ) : (
            <SelectField
              name="companyId"
              label={t("company")}
              required
              options={options.companies.map((c) => ({ value: c.id, label: name(c) }))}
              defaultValue={companyId}
              onChange={setCompanyId}
              errors={errors("companyId")}
            />
          )}
          {target === "branch" ? (
            <SelectField
              key={`b-${companyId}`}
              name="branchId"
              label={t("branch")}
              required
              options={ofCompany(options.branches).map((b) => ({ value: b.id, label: name(b) }))}
              hint={t("branchHint")}
              errors={errors("branchId")}
            />
          ) : null}
          {target === "department" ? (
            <SelectField
              key={`d-${companyId}`}
              name="departmentId"
              label={t("department")}
              required
              options={ofCompany(options.departments).map((d) => ({ value: d.id, label: name(d) }))}
              hint={t("departmentHint")}
              errors={errors("departmentId")}
            />
          ) : null}
          <SelectField
            name="layer"
            label={t("layer")}
            required
            options={[
              { value: "base", label: t("layers.base") },
              { value: "seasonal", label: t("layers.seasonal") },
            ]}
            defaultValue={layer}
            onChange={(v) => setLayer(v as "base" | "seasonal")}
            hint={layer === "seasonal" ? t("seasonalHint") : t("baseHint")}
          />
          {layer === "seasonal" ? (
            <div className="flex flex-col gap-1">
              <div>
                <Button type="button" variant="outline" size="sm" onClick={fillRamadan}>
                  <MoonStarIcon aria-hidden />
                  {t("ramadan")}
                </Button>
              </div>
              {ramadanNote ? (
                <p role="status" className="text-caption text-muted-foreground">
                  {ramadanNote}
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-4">
            <TextField
              name="effectiveFrom"
              type="date"
              dir="ltr"
              label={t("from")}
              required
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              errors={errors("effectiveFrom")}
              className="sm:max-w-60"
            />
            <TextField
              name="lastDay"
              type="date"
              dir="ltr"
              label={t("lastDay")}
              hint={layer === "seasonal" ? undefined : t("lastDayHint")}
              required={layer === "seasonal"}
              value={lastDay}
              min={from}
              onChange={(e) => setLastDay(e.target.value)}
              errors={errors("lastDay")}
              className="sm:max-w-60"
            />
          </div>
          <SelectField
            name="kind"
            label={t("kind")}
            required
            options={(["fixed_shift", "weekly", "rotation"] as const).map((k) => ({
              value: k,
              label: t(`kinds.${k}`),
            }))}
            defaultValue={kind}
            onChange={(v) => setKind(v as typeof kind)}
          />
          {kind === "fixed_shift" ? (
            <SelectField
              key={`s-${companyId}`}
              name="shiftId"
              label={t("shift")}
              required
              options={shiftOptions}
              hint={t("fixedHint")}
              errors={errors("shiftId")}
            />
          ) : null}
          {kind === "weekly" ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-medium">{t("weekly")}</legend>
              <p className="text-caption text-muted-foreground">{t("weeklyHint")}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {WEEK.map((d) => (
                  <SelectField
                    key={`${companyId}-${d}`}
                    name="weekly"
                    label={tw(String(d))}
                    noneLabel={t("rest")}
                    options={shiftOptions}
                  />
                ))}
              </div>
              {errors("weekly") ? <p className="text-caption text-danger">{errors("weekly")!.join(" ")}</p> : null}
            </fieldset>
          ) : null}
          {kind === "rotation" ? (
            <>
              <SelectField
                key={`r-${companyId}`}
                name="rotationId"
                label={t("rotation")}
                required
                options={rotationOptions}
                errors={errors("rotationId")}
              />
              <DateField
                name="rotationAnchorDate"
                label={t("anchor")}
                hint={t("anchorHint")}
                required
                defaultValue={from}
                errors={errors("rotationAnchorDate")}
              />
            </>
          ) : null}
          <TextField name="label" label={t("label")} hint={t("labelHint")} maxLength={80} errors={errors("label")} />
        </>
      )}
    </ActionDialog>
  );
}

export function EndAssignmentDialog({ slug, assignmentId, min }: { slug: string; assignmentId: string; min: string }) {
  const t = useTranslations("shifts.assignments");
  return (
    <ActionDialog
      action={endAssignmentAction.bind(null, slug)}
      trigger={t("end")}
      title={t("endTitle")}
      description={t("endDescription")}
      submit={t("end")}
      pending={t("saving")}
      done={t("ended")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="assignmentId" value={assignmentId} />
          <DateField
            name="lastDay"
            label={t("lastDay")}
            required
            min={min}
            defaultValue={min}
            errors={errors("lastDay")}
          />
        </>
      )}
    </ActionDialog>
  );
}

export function WithdrawAssignmentButton({ slug, assignmentId }: { slug: string; assignmentId: string }) {
  const t = useTranslations("shifts.assignments");
  return (
    <ConfirmAction
      action={() => withdrawAssignmentAction(slug, assignmentId)}
      trigger={t("withdraw")}
      title={t("withdrawTitle")}
      body={t("withdrawBody")}
      confirm={t("withdraw")}
      pending={t("saving")}
      done={t("withdrawn")}
      destructive
      variant="ghost"
    />
  );
}

/** One day differs from the schedule: another shift, or a rest day, with a reason. */
export function OverrideDialog({
  slug,
  employeeId,
  shifts,
  today,
}: {
  slug: string;
  employeeId: string;
  shifts: ShiftChoice[];
  today: string;
}) {
  const t = useTranslations("shifts.overrides");
  const name = useNames();
  return (
    <ActionDialog
      action={setOverrideAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("add")}
        </>
      }
      title={t("title")}
      description={t("description")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <DateField name="date" label={t("date")} required defaultValue={today} errors={errors("date")} />
          <SelectField
            name="shiftId"
            label={t("shift")}
            noneLabel={t("rest")}
            options={shifts.filter((s) => s.active).map((s) => ({ value: s.id, label: shiftLabel(name)(s) }))}
            errors={errors("shiftId")}
          />
          <NoteField name="reason" label={t("reason")} required errors={errors("reason")} />
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteOverrideButton({ slug, overrideId }: { slug: string; overrideId: string }) {
  const t = useTranslations("shifts.overrides");
  return (
    <ConfirmAction
      action={() => deleteOverrideAction(slug, overrideId)}
      trigger={t("remove")}
      title={t("removeTitle")}
      body={t("removeBody")}
      confirm={t("remove")}
      pending={t("saving")}
      done={t("removed")}
      destructive
      variant="ghost"
    />
  );
}

/** Another branch the employee may punch at (MODULES G "multiple branches"). */
export function AttendanceBranchDialog({
  slug,
  employeeId,
  branches,
}: {
  slug: string;
  employeeId: string;
  branches: Named[];
}) {
  const t = useTranslations("shifts.branches");
  const name = useNames();
  return (
    <ActionDialog
      action={addAttendanceBranchAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("add")}
        </>
      }
      title={t("title")}
      description={t("description")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <SelectField
            name="branchId"
            label={t("branch")}
            required
            options={branches.map((b) => ({ value: b.id, label: name(b) }))}
            errors={errors("branchId")}
          />
        </>
      )}
    </ActionDialog>
  );
}

export function RemoveBranchButton({ slug, id, label }: { slug: string; id: string; label: string }) {
  const t = useTranslations("shifts.branches");
  return (
    <ConfirmAction
      action={() => removeAttendanceBranchAction(slug, id)}
      trigger={t("remove")}
      title={t("removeTitle", { branch: label })}
      body={t("removeBody")}
      confirm={t("remove")}
      pending={t("saving")}
      done={t("removed")}
      destructive
      variant="ghost"
    />
  );
}
