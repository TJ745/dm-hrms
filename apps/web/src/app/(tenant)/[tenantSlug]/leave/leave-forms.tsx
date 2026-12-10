"use client";

import { Button } from "@dmhr/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@dmhr/ui/components/dialog";
import { Field } from "@dmhr/ui/components/field";
import { Input } from "@dmhr/ui/components/input";
import {
  ACCRUAL_METHODS,
  EXCESS_ACTIONS,
  LEAVE_CATEGORIES,
  LEAVE_COUNTINGS,
  LEAVE_UNITS,
  POLICY_TARGETS,
  TIER_YEAR_BASES,
} from "@dmhr/validation";
import { CalendarPlusIcon, Loader2Icon, PlusIcon } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { FormError, type FormState, TextField, useFieldErrors } from "@/components/form";
import { NoteField } from "../attendance/attendance-forms";
import { ActionDialog, DateField } from "../employees/form-kit";
import { CheckboxField, CodeField, type Errors, NameFields, type Option, SelectField } from "../organization/org-ui";
import {
  addPolicyVersionAction,
  adjustBalanceAction,
  assignPolicyAction,
  changeLeaveAction,
  createLeavePolicyAction,
  createLeaveTypeAction,
  projectedBalanceAction,
  requestCancellationAction,
  requestLeaveUploadAction,
  submitLeaveAction,
  updateLeavePolicyAction,
  updateLeaveTypeAction,
} from "./actions";

/** D47: PDF, JPG and PNG up to 20 MB. The server checks the bytes again. */
const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const FILE_MAX = 20 * 1024 * 1024;
const ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

type Unit = (typeof LEAVE_UNITS)[number];

export type RequestableTypeOption = {
  id: string;
  nameAr: string;
  nameEn: string;
  unit: Unit;
  usesBalance: boolean;
  requiresAttachment: boolean;
  allowAdvance: boolean;
  maxPerRequest: number | null;
};

function useAmountText() {
  const t = useTranslations("leave.amount");
  const f = useFormatter();
  return (value: number, unit: Unit) =>
    t(unit === "hour" ? "hours" : "days", {
      count: Math.abs(value),
      value: f.number(value, { maximumFractionDigits: 2 }),
    });
}

const fieldError = (field: string, key: string): FormState => ({
  ok: false,
  error: { code: "VALIDATION", messageKey: "errors.validation.invalid", fieldErrors: { [field]: [key] } },
});

// --- Requests ------------------------------------------------------------------------------------

/**
 * Asking for leave (MODULES I "Applications"): for oneself, or for an employee on their behalf
 * (`employeeId`). The balance it will be checked against is shown as the dates change (D55); the
 * server counts the days from the schedule and the calendar, and checks everything again.
 */
export function RequestLeaveDialog({
  slug,
  employeeId,
  types,
  delegates,
  today,
  triggerVariant = "default",
}: {
  slug: string;
  employeeId?: string;
  types: RequestableTypeOption[];
  delegates: Option[];
  today: string;
  triggerVariant?: React.ComponentProps<typeof Button>["variant"];
}) {
  const t = useTranslations("leave.request");
  const ar = useLocale() === "ar";
  const amountText = useAmountText();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const errors = useFieldErrors(state);
  const fileId = useId();
  const [typeId, setTypeId] = useState(types.length === 1 ? types[0]!.id : "");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const type = types.find((x) => x.id === typeId) ?? null;
  // The balance on the first day of leave (D55), for the type and day it was fetched for.
  const [fetched, setFetched] = useState<{ key: string; value: number | "none" } | null>(null);
  const projectionKey = open && type?.usesBalance && startDate ? `${type.id}|${startDate}` : null;
  const projection = projectionKey && fetched?.key === projectionKey ? fetched.value : null;

  useEffect(() => {
    if (!projectionKey) return;
    const [leaveTypeId, date] = projectionKey.split("|");
    let live = true;
    void projectedBalanceAction(slug, { employeeId, leaveTypeId, date }).then((r) => {
      if (live && r.ok) setFetched({ key: projectionKey, value: r.data ? r.data.available : "none" });
    });
    return () => {
      live = false;
    };
  }, [projectionKey, slug, employeeId]);

  const submit = (form: HTMLFormElement) =>
    start(async () => {
      const fd = new FormData(form);
      const file = fd.get("file");
      let attachmentFileId: string | undefined;
      if (file instanceof File && file.size > 0) {
        if (!FILE_TYPES.includes(file.type) || file.size > FILE_MAX)
          return setState(fieldError("file", "leave.request.fileRule"));
        const requested = await requestLeaveUploadAction(slug, {
          employeeId,
          fileName: file.name.slice(0, 200),
          contentType: file.type,
          size: file.size,
        });
        if (!requested.ok) return setState(requested);
        const put = await fetch(requested.data.uploadUrl, {
          method: "PUT",
          body: file,
          headers: { "content-type": file.type },
        }).catch(() => null);
        if (!put?.ok) return setState({ ok: false, error: { code: "UPLOAD", messageKey: "documents.upload.failed" } });
        attachmentFileId = requested.data.fileId;
      } else if (type?.requiresAttachment) {
        return setState(fieldError("file", "errors.leave.attachmentRequired"));
      }
      const hourly = type?.unit === "hour";
      const result = await submitLeaveAction(slug, {
        employeeId,
        leaveTypeId: fd.get("leaveTypeId"),
        startDate: fd.get("startDate"),
        endDate: hourly ? fd.get("startDate") : fd.get("endDate"),
        startHalf: fd.get("startHalf") === "on",
        endHalf: fd.get("endHalf") === "on",
        hours: hourly ? fd.get("hours") : undefined,
        reason: fd.get("reason"),
        contact: fd.get("contact"),
        delegateEmployeeId: fd.get("delegateEmployeeId"),
        attachmentFileId,
      });
      if (!result.ok) return setState(result);
      setOpen(false);
      setState(null);
      toast.success(
        result.data.status === "approved"
          ? t("approved")
          : t("submitted", { amount: amountText(result.data.amount, type?.unit ?? "day") }),
      );
    });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setState(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant={triggerVariant} size="sm">
          <CalendarPlusIcon aria-hidden />
          {t("trigger")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {open ? (
          types.length === 0 ? (
            <p className="text-muted-foreground">{t("noTypes")}</p>
          ) : (
            <form
              noValidate
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                submit(e.currentTarget);
              }}
            >
              <FormError state={state} />
              <SelectField
                name="leaveTypeId"
                label={t("type")}
                required
                options={types.map((x) => ({ value: x.id, label: ar ? x.nameAr : x.nameEn }))}
                defaultValue={typeId}
                onChange={setTypeId}
                errors={errors("leaveTypeId")}
                hint={
                  type?.maxPerRequest
                    ? t("maxPerRequest", { amount: amountText(type.maxPerRequest, type.unit) })
                    : undefined
                }
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  type="date"
                  dir="ltr"
                  name="startDate"
                  label={type?.unit === "hour" ? t("day") : t("startDate")}
                  required
                  value={startDate}
                  max={type && !type.allowAdvance ? today : undefined}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    if (e.target.value > endDate) setEndDate(e.target.value);
                  }}
                  errors={errors("startDate")}
                />
                {type?.unit === "hour" ? (
                  <TextField
                    type="number"
                    dir="ltr"
                    name="hours"
                    label={t("hours")}
                    hint={t("hoursHint")}
                    required
                    min={0.25}
                    max={24}
                    step={0.25}
                    errors={errors("hours")}
                  />
                ) : (
                  <TextField
                    type="date"
                    dir="ltr"
                    name="endDate"
                    label={t("endDate")}
                    required
                    value={endDate}
                    min={startDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    errors={errors("endDate")}
                  />
                )}
              </div>
              {type?.unit === "half_day" ? (
                <div className="flex flex-col gap-2">
                  <CheckboxField name="startHalf" label={t("startHalf")} />
                  {endDate !== startDate ? <CheckboxField name="endHalf" label={t("endHalf")} /> : null}
                  {errors("startHalf") || errors("endHalf") ? (
                    <p role="alert" className="text-caption text-danger">
                      {[...(errors("startHalf") ?? []), ...(errors("endHalf") ?? [])].join(" ")}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {type?.usesBalance ? (
                <p className="rounded-md border border-info-border bg-info-bg p-3 text-info" aria-live="polite">
                  {projection === null
                    ? t("projecting")
                    : projection === "none"
                      ? t("noPolicy")
                      : t("projected", { amount: amountText(projection, type.unit) })}
                </p>
              ) : type ? (
                <p className="text-muted-foreground">{t("noBalanceType")}</p>
              ) : null}
              <NoteField name="reason" label={t("reason")} errors={errors("reason")} />
              <TextField
                name="contact"
                label={t("contact")}
                hint={t("contactHint")}
                maxLength={200}
                errors={errors("contact")}
              />
              {delegates.length > 0 ? (
                <SelectField
                  name="delegateEmployeeId"
                  label={t("delegate")}
                  options={delegates}
                  noneLabel={t("noDelegate")}
                  errors={errors("delegateEmployeeId")}
                />
              ) : null}
              <Field
                id={fileId}
                label={t("attachment")}
                hint={type?.requiresAttachment ? t("attachmentRequired") : t("attachmentHint")}
                required={type?.requiresAttachment}
                errors={errors("file") ?? errors("attachmentFileId")}
              >
                {(control) => (
                  <Input
                    type="file"
                    name="file"
                    accept={ACCEPT}
                    className="file:me-3 file:rounded-md file:border file:bg-card file:px-3"
                    {...control}
                  />
                )}
              </Field>
              <div>
                <Button type="submit" disabled={pending} aria-disabled={pending}>
                  {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                  {pending ? t("sending") : t("send")}
                </Button>
              </div>
            </form>
          )
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Approved leave that hasn't started: a cancellation request to the manager (D53). */
export function CancellationDialog({ slug, requestId }: { slug: string; requestId: string }) {
  const t = useTranslations("leave.cancel");
  return (
    <ActionDialog
      action={requestCancellationAction.bind(null, slug)}
      trigger={t("trigger")}
      title={t("title")}
      description={t("description")}
      submit={t("submit")}
      pending={t("sending")}
      done={t("done")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="requestId" value={requestId} />
          <NoteField name="reason" label={t("reason")} required errors={errors("reason")} />
        </>
      )}
    </ActionDialog>
  );
}

/** HR, once leave has started (D53): a new last day, or cancel what hasn't been taken. */
export function ChangeLeaveDialog({
  slug,
  requestId,
  min,
  max,
}: {
  slug: string;
  requestId: string;
  min: string;
  max: string;
}) {
  const t = useTranslations("leave.change");
  return (
    <ActionDialog
      action={changeLeaveAction.bind(null, slug)}
      trigger={t("trigger")}
      title={t("title")}
      description={t("description")}
      submit={t("submit")}
      pending={t("saving")}
      done={t("done")}
      destructive
    >
      {(errors) => (
        <>
          <input type="hidden" name="requestId" value={requestId} />
          <DateField
            name="lastDay"
            label={t("lastDay")}
            hint={t("lastDayHint")}
            min={min}
            max={max}
            errors={errors("lastDay")}
          />
          <NoteField name="reason" label={t("reason")} required errors={errors("reason")} />
        </>
      )}
    </ActionDialog>
  );
}

// --- Balances ------------------------------------------------------------------------------------

/** A manual adjustment, plus or minus, with a reason (MODULES I; audited). */
export function AdjustBalanceDialog({
  slug,
  employeeId,
  types,
}: {
  slug: string;
  employeeId: string;
  types: Option[];
}) {
  const t = useTranslations("leave.adjust");
  return (
    <ActionDialog
      action={adjustBalanceAction.bind(null, slug)}
      trigger={t("trigger")}
      title={t("title")}
      description={t("description")}
      submit={t("submit")}
      pending={t("saving")}
      done={t("done")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <SelectField name="leaveTypeId" label={t("type")} required options={types} errors={errors("leaveTypeId")} />
          <TextField
            type="number"
            dir="ltr"
            name="amount"
            label={t("amount")}
            hint={t("amountHint")}
            required
            step="0.0001"
            min={-366}
            max={366}
            className="sm:max-w-60"
            errors={errors("amount")}
          />
          <DateField name="date" label={t("date")} hint={t("dateHint")} errors={errors("date")} />
          <NoteField name="note" label={t("note")} required errors={errors("note")} />
        </>
      )}
    </ActionDialog>
  );
}

// --- Leave types ---------------------------------------------------------------------------------

export type LeaveTypeDefaults = {
  id: string;
  version: number;
  nameAr: string;
  nameEn: string;
  unit: Unit;
  counting: (typeof LEAVE_COUNTINGS)[number];
  paidPercent: number;
  tiers: { days: number; percent: number }[];
  tierYearBasis: (typeof TIER_YEAR_BASES)[number] | null;
  usesBalance: boolean;
  requiresAttachment: boolean;
  allowAdvance: boolean;
  maxPerRequest: number | null;
  maxPerYear: number | null;
  minServiceMonths: number | null;
  gender: "male" | "female" | null;
  oncePerEmployment: boolean;
  active: boolean;
};

const TIER_ROWS = 6;
const num = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

function TypeFields({ errors, defaults }: { errors: Errors; defaults?: LeaveTypeDefaults }) {
  const t = useTranslations("leave.types");
  return (
    <>
      <NameFields errors={errors} defaults={defaults} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="unit"
          label={t("unit")}
          required
          options={LEAVE_UNITS.map((u) => ({ value: u, label: t(`units.${u}`) }))}
          defaultValue={defaults?.unit ?? "day"}
          errors={errors("unit")}
        />
        <SelectField
          name="counting"
          label={t("counting")}
          required
          options={LEAVE_COUNTINGS.map((c) => ({ value: c, label: t(`countings.${c}`) }))}
          defaultValue={defaults?.counting ?? "working_days"}
          errors={errors("counting")}
        />
      </div>
      <TextField
        type="number"
        dir="ltr"
        name="paidPercent"
        label={t("paidPercent")}
        hint={t("paidPercentHint")}
        required
        min={0}
        max={100}
        defaultValue={num(defaults?.paidPercent ?? 100)}
        className="sm:max-w-60"
        errors={errors("paidPercent")}
      />
      <fieldset className="flex flex-col gap-3 rounded-md border p-3">
        <legend className="px-1 font-medium">{t("tiers")}</legend>
        <p className="text-caption text-muted-foreground">{t("tiersHint")}</p>
        {Array.from({ length: TIER_ROWS }, (_, i) => (
          <div key={i} className="grid gap-3 sm:grid-cols-2">
            <TextField
              type="number"
              dir="ltr"
              name={`tiers.${i}.days`}
              label={t("tierDays", { n: i + 1 })}
              min={1}
              max={365}
              defaultValue={num(defaults?.tiers[i]?.days)}
              errors={errors(`tiers.${i}.days`)}
            />
            <TextField
              type="number"
              dir="ltr"
              name={`tiers.${i}.percent`}
              label={t("tierPercent", { n: i + 1 })}
              min={0}
              max={100}
              defaultValue={num(defaults?.tiers[i]?.percent)}
              errors={errors(`tiers.${i}.percent`)}
            />
          </div>
        ))}
        {errors("tiers") ? <p className="text-caption text-danger">{errors("tiers")!.join(" ")}</p> : null}
        <SelectField
          name="tierYearBasis"
          label={t("tierYearBasis")}
          options={TIER_YEAR_BASES.map((b) => ({ value: b, label: t(`tierYearBases.${b}`) }))}
          noneLabel={t("noTiers")}
          defaultValue={defaults?.tierYearBasis ?? ""}
          errors={errors("tierYearBasis")}
        />
      </fieldset>
      <div className="flex flex-col gap-2">
        <CheckboxField
          name="usesBalance"
          label={t("usesBalance")}
          hint={t("usesBalanceHint")}
          defaultChecked={defaults?.usesBalance}
        />
        <CheckboxField
          name="requiresAttachment"
          label={t("requiresAttachment")}
          defaultChecked={defaults?.requiresAttachment}
        />
        <CheckboxField name="allowAdvance" label={t("allowAdvance")} defaultChecked={defaults?.allowAdvance ?? true} />
        <CheckboxField
          name="oncePerEmployment"
          label={t("oncePerEmployment")}
          defaultChecked={defaults?.oncePerEmployment}
        />
        {errors("usesBalance") ? (
          <p role="alert" className="text-caption text-danger">
            {errors("usesBalance")!.join(" ")}
          </p>
        ) : null}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField
          type="number"
          dir="ltr"
          name="maxPerRequest"
          label={t("maxPerRequest")}
          min={0.5}
          max={366}
          step="0.5"
          defaultValue={num(defaults?.maxPerRequest)}
          errors={errors("maxPerRequest")}
        />
        <TextField
          type="number"
          dir="ltr"
          name="maxPerYear"
          label={t("maxPerYear")}
          min={0.5}
          max={366}
          step="0.5"
          defaultValue={num(defaults?.maxPerYear)}
          errors={errors("maxPerYear")}
        />
        <TextField
          type="number"
          dir="ltr"
          name="minServiceMonths"
          label={t("minServiceMonths")}
          min={0}
          max={600}
          defaultValue={num(defaults?.minServiceMonths)}
          errors={errors("minServiceMonths")}
        />
      </div>
      <SelectField
        name="gender"
        label={t("gender")}
        options={[
          { value: "male", label: t("genders.male") },
          { value: "female", label: t("genders.female") },
        ]}
        noneLabel={t("genders.any")}
        defaultValue={defaults?.gender ?? ""}
        errors={errors("gender")}
      />
    </>
  );
}

export function CreateLeaveTypeDialog({ slug, companyId }: { slug: string; companyId: string }) {
  const t = useTranslations("leave.types");
  return (
    <ActionDialog
      action={createLeaveTypeAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("add")}
        </>
      }
      triggerVariant="default"
      title={t("addTitle")}
      submit={t("create")}
      pending={t("saving")}
      done={t("created")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="companyId" value={companyId} />
          <div className="grid gap-4 sm:grid-cols-2">
            <CodeField errors={errors} />
            <SelectField
              name="category"
              label={t("category")}
              required
              options={LEAVE_CATEGORIES.map((c) => ({ value: c, label: t(`categories.${c}`) }))}
              defaultValue="custom"
              errors={errors("category")}
            />
          </div>
          <TypeFields errors={errors} />
        </>
      )}
    </ActionDialog>
  );
}

export function EditLeaveTypeDialog({ slug, type, label }: { slug: string; type: LeaveTypeDefaults; label: string }) {
  const t = useTranslations("leave.types");
  return (
    <ActionDialog
      action={updateLeaveTypeAction.bind(null, slug)}
      trigger={
        <>
          {t("edit")}
          <span className="sr-only"> {label}</span>
        </>
      }
      title={t("editTitle", { name: label })}
      description={t("editDescription")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="leaveTypeId" value={type.id} />
          <input type="hidden" name="expectedVersion" value={type.version} />
          <TypeFields errors={errors} defaults={type} />
          <CheckboxField name="active" label={t("active")} hint={t("activeHint")} defaultChecked={type.active} />
        </>
      )}
    </ActionDialog>
  );
}

// --- Policies ------------------------------------------------------------------------------------

export type VersionDefaults = {
  accrualMethod: (typeof ACCRUAL_METHODS)[number];
  steps: { afterYears: number; days: number }[];
  carryForwardCap: number | null;
  carryExpiryMonths: number | null;
  excessAction: (typeof EXCESS_ACTIONS)[number];
  encashmentAllowed: boolean;
};

const STEP_ROWS = 6;

function VersionFields({ errors, defaults, today }: { errors: Errors; defaults?: VersionDefaults; today: string }) {
  const t = useTranslations("leave.policies");
  const steps = defaults?.steps ?? [
    { afterYears: 0, days: 21 },
    { afterYears: 5, days: 30 },
  ];
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <DateField
          name="effectiveFrom"
          label={t("effectiveFrom")}
          hint={t("effectiveFromHint")}
          required
          min={today}
          defaultValue={today}
          errors={errors("effectiveFrom")}
        />
        <SelectField
          name="accrualMethod"
          label={t("accrualMethod")}
          required
          options={ACCRUAL_METHODS.map((m) => ({ value: m, label: t(`accrualMethods.${m}`) }))}
          defaultValue={defaults?.accrualMethod ?? "monthly"}
          errors={errors("accrualMethod")}
        />
      </div>
      <fieldset className="flex flex-col gap-3 rounded-md border p-3">
        <legend className="px-1 font-medium">{t("steps")}</legend>
        <p className="text-caption text-muted-foreground">{t("stepsHint")}</p>
        {Array.from({ length: STEP_ROWS }, (_, i) => (
          <div key={i} className="grid gap-3 sm:grid-cols-2">
            <TextField
              type="number"
              dir="ltr"
              name={`steps.${i}.afterYears`}
              label={t("afterYears", { n: i + 1 })}
              min={0}
              max={50}
              defaultValue={num(steps[i]?.afterYears)}
              errors={errors(`steps.${i}.afterYears`)}
            />
            <TextField
              type="number"
              dir="ltr"
              name={`steps.${i}.days`}
              label={t("daysPerYear", { n: i + 1 })}
              min={0}
              max={366}
              step="0.5"
              defaultValue={num(steps[i]?.days)}
              errors={errors(`steps.${i}.days`)}
            />
          </div>
        ))}
        {errors("steps") ? <p className="text-caption text-danger">{errors("steps")!.join(" ")}</p> : null}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          type="number"
          dir="ltr"
          name="carryForwardCap"
          label={t("carryForwardCap")}
          hint={t("carryForwardCapHint")}
          min={0}
          max={366}
          step="0.5"
          defaultValue={num(defaults?.carryForwardCap)}
          errors={errors("carryForwardCap")}
        />
        <TextField
          type="number"
          dir="ltr"
          name="carryExpiryMonths"
          label={t("carryExpiryMonths")}
          hint={t("carryExpiryMonthsHint")}
          min={1}
          max={60}
          defaultValue={num(defaults?.carryExpiryMonths)}
          errors={errors("carryExpiryMonths")}
        />
      </div>
      <SelectField
        name="excessAction"
        label={t("excessAction")}
        required
        options={EXCESS_ACTIONS.map((a) => ({ value: a, label: t(`excessActions.${a}`) }))}
        defaultValue={defaults?.excessAction ?? "expire"}
        errors={errors("excessAction")}
      />
      <CheckboxField
        name="encashmentAllowed"
        label={t("encashmentAllowed")}
        hint={t("encashmentAllowedHint")}
        defaultChecked={defaults?.encashmentAllowed}
      />
    </>
  );
}

export function CreatePolicyDialog({
  slug,
  companyId,
  types,
  today,
}: {
  slug: string;
  companyId: string;
  types: Option[];
  today: string;
}) {
  const t = useTranslations("leave.policies");
  return (
    <ActionDialog
      action={createLeavePolicyAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("add")}
        </>
      }
      triggerVariant="default"
      title={t("addTitle")}
      description={t("addDescription")}
      submit={t("create")}
      pending={t("saving")}
      done={t("created")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="companyId" value={companyId} />
          <SelectField name="leaveTypeId" label={t("type")} required options={types} errors={errors("leaveTypeId")} />
          <CodeField errors={errors} />
          <NameFields errors={errors} />
          <VersionFields errors={errors} today={today} />
        </>
      )}
    </ActionDialog>
  );
}

export function EditPolicyDialog({
  slug,
  policy,
}: {
  slug: string;
  policy: { id: string; version: number; nameAr: string; nameEn: string; active: boolean };
}) {
  const t = useTranslations("leave.policies");
  return (
    <ActionDialog
      action={updateLeavePolicyAction.bind(null, slug)}
      trigger={t("edit")}
      title={t("editTitle")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="policyId" value={policy.id} />
          <input type="hidden" name="expectedVersion" value={policy.version} />
          <NameFields errors={errors} defaults={policy} />
          <CheckboxField name="active" label={t("active")} hint={t("activeHint")} defaultChecked={policy.active} />
        </>
      )}
    </ActionDialog>
  );
}

export function AddVersionDialog({
  slug,
  policyId,
  defaults,
  today,
}: {
  slug: string;
  policyId: string;
  defaults?: VersionDefaults;
  today: string;
}) {
  const t = useTranslations("leave.policies");
  return (
    <ActionDialog
      action={addPolicyVersionAction.bind(null, slug)}
      trigger={t("addVersion")}
      title={t("addVersionTitle")}
      description={t("addVersionDescription")}
      submit={t("addVersion")}
      pending={t("saving")}
      done={t("versionAdded")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="policyId" value={policyId} />
          <VersionFields errors={errors} defaults={defaults} today={today} />
        </>
      )}
    </ActionDialog>
  );
}

type Target = (typeof POLICY_TARGETS)[number];

/** Who the policy applies to: the company, a branch, a grade, an employee category or one employee. */
export function AssignPolicyDialog({
  slug,
  policyId,
  targets,
  today,
}: {
  slug: string;
  policyId: string;
  targets: Record<Exclude<Target, "company">, Option[]>;
  today: string;
}) {
  const t = useTranslations("leave.policies");
  const [target, setTarget] = useState<Target>("company");
  return (
    <ActionDialog
      action={assignPolicyAction.bind(null, slug)}
      trigger={t("assign")}
      title={t("assignTitle")}
      description={t("assignDescription")}
      submit={t("assign")}
      pending={t("saving")}
      done={t("assigned")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="policyId" value={policyId} />
          <SelectField
            name="targetType"
            label={t("targetType")}
            required
            options={POLICY_TARGETS.map((x) => ({ value: x, label: t(`targets.${x}`) }))}
            defaultValue={target}
            onChange={(v) => setTarget(v as Target)}
            errors={errors("targetType")}
          />
          {target !== "company" ? (
            <SelectField
              key={target}
              name="targetId"
              label={t(`targets.${target}`)}
              required
              options={targets[target]}
              noneLabel={targets[target].length === 0 ? t("noTargets") : t("chooseTarget")}
              errors={errors("targetId")}
            />
          ) : null}
          <TextField
            type="number"
            dir="ltr"
            name="priority"
            label={t("priority")}
            hint={t("priorityHint")}
            min={0}
            max={100}
            defaultValue="0"
            className="sm:max-w-60"
            errors={errors("priority")}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <DateField
              name="effectiveFrom"
              label={t("effectiveFrom")}
              required
              defaultValue={today}
              errors={errors("effectiveFrom")}
            />
            <DateField
              name="effectiveTo"
              label={t("effectiveTo")}
              hint={t("effectiveToHint")}
              errors={errors("effectiveTo")}
            />
          </div>
        </>
      )}
    </ActionDialog>
  );
}
