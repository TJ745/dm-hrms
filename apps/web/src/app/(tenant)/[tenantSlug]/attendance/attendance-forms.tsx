"use client";

import { Field } from "@dmhr/ui/components/field";
import { Textarea } from "@dmhr/ui/components/textarea";
import { PUNCH_TYPES } from "@dmhr/validation";
import { CalculatorIcon, CheckIcon, PlusIcon, TimerIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { TextField } from "@/components/form";
import { ActionDialog, DateField } from "../employees/form-kit";
import { CheckboxField, SelectField } from "../organization/org-ui";
import {
  manualPunchAction,
  recalculateAction,
  requestOvertimeAction,
  reviewPunchAction,
  submitOvertimeAction,
  voidPunchAction,
} from "./actions";
import { requestMyOvertimeAction, submitMyOvertimeAction } from "../me/attendance/actions";

/** A multi-line reason or note. */
export function NoteField({
  name,
  label,
  errors,
  required,
  hint,
}: {
  name: string;
  label: string;
  errors?: string[];
  required?: boolean;
  hint?: string;
}) {
  const id = useId();
  return (
    <Field id={id} label={label} hint={hint} errors={errors} required={required}>
      {(control) => <Textarea name={name} rows={3} maxLength={1000} {...control} />}
    </Field>
  );
}

function usePunchTypes() {
  const t = useTranslations("attendance.punch");
  return PUNCH_TYPES.map((p) => ({ value: p, label: t(p) }));
}

/** HR enters a punch by hand, with a reason (MODULES G "manual attendance"). */
export function ManualPunchDialog({
  slug,
  employeeId,
  defaultDate,
  max,
}: {
  slug: string;
  employeeId: string;
  defaultDate: string;
  max: string;
}) {
  const t = useTranslations("attendance.manual");
  const types = usePunchTypes();
  return (
    <ActionDialog
      action={manualPunchAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("add")}
        </>
      }
      title={t("title")}
      description={t("description")}
      submit={t("submit")}
      pending={t("saving")}
      done={t("done")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <DateField
            name="workDate"
            label={t("workDate")}
            required
            defaultValue={defaultDate}
            max={max}
            errors={errors("workDate")}
          />
          <SelectField
            name="type"
            label={t("type")}
            required
            options={types}
            defaultValue="check_in"
            errors={errors("type")}
          />
          <TextField
            name="time"
            type="time"
            dir="ltr"
            label={t("time")}
            required
            errors={errors("time")}
            className="sm:max-w-40"
          />
          <CheckboxField name="nextDay" label={t("nextDay")} hint={t("nextDayHint")} />
          <NoteField name="note" label={t("note")} required errors={errors("note")} />
        </>
      )}
    </ActionDialog>
  );
}

/** Voids a punch with a reason; the punch stays in the record, crossed out (append-only). */
export function VoidPunchDialog({ slug, eventId, label }: { slug: string; eventId: string; label: string }) {
  const t = useTranslations("attendance.void");
  return (
    <ActionDialog
      action={voidPunchAction.bind(null, slug)}
      trigger={
        <>
          <XIcon aria-hidden />
          <span>{t("trigger")}</span>
          <span className="sr-only">{label}</span>
        </>
      }
      triggerVariant="ghost"
      title={t("title")}
      description={t("description", { punch: label })}
      submit={t("submit")}
      pending={t("saving")}
      done={t("done")}
      destructive
    >
      {(errors) => (
        <>
          <input type="hidden" name="eventId" value={eventId} />
          <NoteField name="reason" label={t("reason")} required errors={errors("reason")} />
        </>
      )}
    </ActionDialog>
  );
}

/** A flagged punch (out of the fence, mock location): accept it so it counts, or reject it. */
export function ReviewButtons({ slug, eventId, label }: { slug: string; eventId: string; label: string }) {
  const t = useTranslations("attendance.review");
  const action = reviewPunchAction.bind(null, slug);
  return (
    <div className="flex flex-wrap gap-1">
      <ActionDialog
        action={action}
        trigger={
          <>
            <CheckIcon aria-hidden />
            <span>{t("accept")}</span>
            <span className="sr-only">{label}</span>
          </>
        }
        title={t("acceptTitle")}
        description={t("acceptBody", { punch: label })}
        submit={t("accept")}
        pending={t("saving")}
        done={t("accepted")}
      >
        {() => (
          <>
            <input type="hidden" name="eventId" value={eventId} />
            <input type="hidden" name="decision" value="accept" />
          </>
        )}
      </ActionDialog>
      <ActionDialog
        action={action}
        trigger={
          <>
            <XIcon aria-hidden />
            <span>{t("reject")}</span>
            <span className="sr-only">{label}</span>
          </>
        }
        title={t("rejectTitle")}
        description={t("rejectBody", { punch: label })}
        submit={t("reject")}
        pending={t("saving")}
        done={t("rejected")}
        destructive
      >
        {(errors) => (
          <>
            <input type="hidden" name="eventId" value={eventId} />
            <input type="hidden" name="decision" value="reject" />
            <NoteField name="reason" label={t("reason")} required errors={errors("reason")} />
          </>
        )}
      </ActionDialog>
    </div>
  );
}

/** Re-runs the calculation for a range (after a settings or calendar change). Locked days stay. */
export function RecalculateDialog({
  slug,
  employeeId,
  from,
  to,
}: {
  slug: string;
  employeeId: string;
  from: string;
  to: string;
}) {
  const t = useTranslations("attendance.recalculate");
  return (
    <ActionDialog
      action={recalculateAction.bind(null, slug)}
      trigger={
        <>
          <CalculatorIcon aria-hidden />
          {t("trigger")}
        </>
      }
      title={t("title")}
      description={t("description")}
      submit={t("submit")}
      pending={t("saving")}
      done={t("done")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <div className="flex flex-wrap gap-4">
            <DateField name="from" label={t("from")} required defaultValue={from} errors={errors("from")} />
            <DateField name="to" label={t("to")} required defaultValue={to} errors={errors("to")} />
          </div>
        </>
      )}
    </ActionDialog>
  );
}

/** Pay or time off in lieu (D52); time off only where the plan has leave. */
function CompensationField({ timeOff, errors }: { timeOff?: boolean; errors?: string[] }) {
  const t = useTranslations("attendance.overtime");
  if (!timeOff) return <input type="hidden" name="compensation" value="pay" />;
  return (
    <SelectField
      name="compensation"
      label={t("compensation")}
      hint={t("compensationHint")}
      required
      defaultValue="pay"
      options={[
        { value: "pay", label: t("compensations.pay") },
        { value: "time_off", label: t("compensations.time_off") },
      ]}
      errors={errors}
    />
  );
}

/**
 * Overtime asked for ahead of a day (pre-approval, CALCULATIONS §5.1). With `employeeId`, HR or
 * a manager asks for an employee (overtime.manage); without, the member asks for themself.
 */
export function OvertimeRequestDialog({
  slug,
  employeeId,
  min,
  timeOff,
}: {
  slug: string;
  employeeId?: string;
  min: string;
  timeOff?: boolean;
}) {
  const t = useTranslations("attendance.overtime.request");
  return (
    <ActionDialog
      action={(employeeId ? requestOvertimeAction : requestMyOvertimeAction).bind(null, slug)}
      trigger={
        <>
          <TimerIcon aria-hidden />
          {t("trigger")}
        </>
      }
      title={t("title")}
      description={t("description")}
      submit={t("submit")}
      pending={t("saving")}
      done={t("done")}
    >
      {(errors) => (
        <>
          {employeeId ? <input type="hidden" name="employeeId" value={employeeId} /> : null}
          <DateField
            name="workDate"
            label={t("workDate")}
            required
            min={min}
            defaultValue={min}
            errors={errors("workDate")}
          />
          <TextField
            name="minutes"
            type="number"
            inputMode="numeric"
            dir="ltr"
            min={15}
            max={720}
            step={15}
            label={t("minutes")}
            hint={t("minutesHint")}
            required
            errors={errors("minutes")}
            className="sm:max-w-40"
          />
          <CompensationField timeOff={timeOff} errors={errors("compensation")} />
          <NoteField name="reason" label={t("reason")} required errors={errors("reason")} />
        </>
      )}
    </ActionDialog>
  );
}

/** Sends calculated overtime for approval (manager, then HR: D51). */
export function OvertimeSubmitDialog({
  slug,
  overtimeId,
  self,
  timeOff,
}: {
  slug: string;
  overtimeId: string;
  self?: boolean;
  timeOff?: boolean;
}) {
  const t = useTranslations("attendance.overtime.submit");
  return (
    <ActionDialog
      action={(self ? submitMyOvertimeAction : submitOvertimeAction).bind(null, slug)}
      trigger={t("trigger")}
      title={t("title")}
      description={t("description")}
      submit={t("submit")}
      pending={t("saving")}
      done={t("done")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="overtimeId" value={overtimeId} />
          <CompensationField timeOff={timeOff} errors={errors("compensation")} />
          <NoteField name="reason" label={t("reason")} errors={errors("reason")} />
        </>
      )}
    </ActionDialog>
  );
}
