"use client";

import { Field } from "@dmhr/ui/components/field";
import { Textarea } from "@dmhr/ui/components/textarea";
import { EXIT_TYPES, MANUAL_LINE_KINDS, formatFactorSteps } from "@dmhr/validation";
import { CopyIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { ConfirmAction } from "@/components/confirm-action";
import { TextField } from "@/components/form";
import { ActionDialog } from "../employees/form-kit";
import { CheckboxField, type Errors, NameFields, SelectField } from "../organization/org-ui";
import {
  activateRuleSetAction,
  addManualLineAction,
  addRuleVersionAction,
  copyRuleSetAction,
  createSettlementAction,
  lockSettlementAction,
  markSettlementPaidAction,
  overrideLineAction,
  recalculateSettlementAction,
  removeManualLineAction,
  reverseSettlementAction,
  submitSettlementAction,
  withdrawSettlementAction,
} from "./actions";

function ReasonField({
  name,
  label,
  errors,
  required,
}: {
  name: string;
  label: string;
  errors: Errors;
  required?: boolean;
}) {
  const id = useId();
  return (
    <Field id={id} label={label} errors={errors(name)} required={required}>
      {(control) => <Textarea name={name} rows={3} maxLength={500} required={required} {...control} />}
    </Field>
  );
}

/** An Art. 87 exception for a resignation (D64): a checkbox and its reason. */
function Art87Fields({ errors, art87, reason }: { errors: Errors; art87?: boolean; reason?: string | null }) {
  const t = useTranslations("settlements.calculate");
  const id = useId();
  return (
    <>
      <CheckboxField name="art87" label={t("art87")} hint={t("art87Hint")} defaultChecked={art87} />
      <Field id={id} label={t("art87Reason")} hint={t("art87ReasonHint")} errors={errors("art87Reason")}>
        {(control) => <Textarea name="art87Reason" rows={2} maxLength={500} defaultValue={reason ?? ""} {...control} />}
      </Field>
    </>
  );
}

export function CalculateDialog({
  slug,
  employeeId,
  resignation,
  label,
}: {
  slug: string;
  employeeId: string;
  resignation: boolean;
  label: string;
}) {
  const t = useTranslations("settlements.calculate");
  return (
    <ActionDialog
      action={createSettlementAction.bind(null, slug)}
      trigger={
        <>
          {t("action")}
          <span className="sr-only"> {label}</span>
        </>
      }
      triggerVariant="default"
      title={t("title", { name: label })}
      description={t("hint")}
      submit={t("submit")}
      pending={t("calculating")}
      done={t("done")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          {resignation ? <Art87Fields errors={errors} /> : <p className="text-muted-foreground">{t("ready")}</p>}
        </>
      )}
    </ActionDialog>
  );
}

export function RecalculateDialog({
  slug,
  settlementId,
  resignation,
  art87,
  art87Reason,
}: {
  slug: string;
  settlementId: string;
  resignation: boolean;
  art87: boolean;
  art87Reason: string | null;
}) {
  const t = useTranslations("settlements.calculate");
  return (
    <ActionDialog
      action={recalculateSettlementAction.bind(null, slug)}
      trigger={t("recalculate")}
      title={t("recalculateTitle")}
      description={t("recalculateHint")}
      submit={t("recalculate")}
      pending={t("calculating")}
      done={t("recalculated")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="settlementId" value={settlementId} />
          {resignation ? <Art87Fields errors={errors} art87={art87} reason={art87Reason} /> : null}
        </>
      )}
    </ActionDialog>
  );
}

export function OverrideDialog({
  slug,
  settlementId,
  lineId,
  amount,
  label,
}: {
  slug: string;
  settlementId: string;
  lineId: string;
  amount: string;
  label: string;
}) {
  const t = useTranslations("settlements.override");
  return (
    <ActionDialog
      action={overrideLineAction.bind(null, slug)}
      trigger={
        <>
          {t("action")}
          <span className="sr-only"> {label}</span>
        </>
      }
      triggerVariant="ghost"
      title={t("title", { line: label })}
      description={t("hint")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="settlementId" value={settlementId} />
          <input type="hidden" name="lineId" value={lineId} />
          <TextField
            name="amount"
            label={t("amount")}
            hint={t("amountHint")}
            inputMode="decimal"
            dir="ltr"
            required
            defaultValue={amount}
            errors={errors("amount")}
          />
          <ReasonField name="reason" label={t("reason")} errors={errors} required />
        </>
      )}
    </ActionDialog>
  );
}

export function ManualLineDialog({ slug, settlementId }: { slug: string; settlementId: string }) {
  const t = useTranslations("settlements.manual");
  const tk = useTranslations("settlements.lineKinds");
  return (
    <ActionDialog
      action={addManualLineAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("add")}
        </>
      }
      title={t("title")}
      submit={t("add")}
      pending={t("saving")}
      done={t("added")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="settlementId" value={settlementId} />
          <SelectField
            name="kind"
            label={t("kind")}
            required
            defaultValue="manual_earning"
            options={MANUAL_LINE_KINDS.map((k) => ({ value: k, label: tk(k) }))}
            errors={errors("kind")}
          />
          <TextField
            name="description"
            label={t("description")}
            required
            maxLength={200}
            errors={errors("description")}
          />
          <TextField
            name="amount"
            label={t("amount")}
            hint={t("amountHint")}
            inputMode="decimal"
            dir="ltr"
            required
            errors={errors("amount")}
          />
        </>
      )}
    </ActionDialog>
  );
}

export function RemoveLineButton({
  slug,
  settlementId,
  lineId,
  label,
}: {
  slug: string;
  settlementId: string;
  lineId: string;
  label: string;
}) {
  const t = useTranslations("settlements.manual");
  return (
    <ConfirmAction
      action={() => removeManualLineAction(slug, settlementId, lineId)}
      trigger={
        <>
          {t("remove")}
          <span className="sr-only"> {label}</span>
        </>
      }
      title={t("removeTitle")}
      body={t("removeBody", { line: label })}
      confirm={t("remove")}
      pending={t("saving")}
      done={t("removed")}
      variant="ghost"
      destructive
    />
  );
}

export function SubmitSettlementButton({ slug, settlementId }: { slug: string; settlementId: string }) {
  const t = useTranslations("settlements.detail");
  return (
    <ConfirmAction
      action={() => submitSettlementAction(slug, settlementId)}
      trigger={t("submit")}
      title={t("submitTitle")}
      body={t("submitBody")}
      confirm={t("submit")}
      pending={t("working")}
      done={t("submitted")}
      variant="default"
    />
  );
}

export function WithdrawSettlementButton({ slug, settlementId }: { slug: string; settlementId: string }) {
  const t = useTranslations("settlements.detail");
  return (
    <ConfirmAction
      action={() => withdrawSettlementAction(slug, settlementId)}
      trigger={t("withdraw")}
      title={t("withdrawTitle")}
      body={t("withdrawBody")}
      confirm={t("withdraw")}
      pending={t("working")}
      done={t("withdrawn")}
      destructive
    />
  );
}

export function LockSettlementButton({ slug, settlementId }: { slug: string; settlementId: string }) {
  const t = useTranslations("settlements.detail");
  return (
    <ConfirmAction
      action={() => lockSettlementAction(slug, settlementId)}
      trigger={t("lock")}
      title={t("lockTitle")}
      body={t("lockBody")}
      confirm={t("lock")}
      pending={t("working")}
      done={t("locked")}
      variant="default"
    />
  );
}

export function PaidDialog({ slug, settlementId, today }: { slug: string; settlementId: string; today: string }) {
  const t = useTranslations("settlements.detail");
  return (
    <ActionDialog
      action={markSettlementPaidAction.bind(null, slug)}
      trigger={t("pay")}
      triggerVariant="default"
      title={t("payTitle")}
      description={t("payHint")}
      submit={t("pay")}
      pending={t("working")}
      done={t("paid")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="settlementId" value={settlementId} />
          <TextField
            name="paidOn"
            type="date"
            dir="ltr"
            label={t("paidOn")}
            required
            defaultValue={today}
            errors={errors("paidOn")}
          />
          <TextField name="reference" label={t("reference")} maxLength={200} errors={errors("reference")} />
        </>
      )}
    </ActionDialog>
  );
}

export function ReverseSettlementDialog({ slug, settlementId }: { slug: string; settlementId: string }) {
  const t = useTranslations("settlements.detail");
  return (
    <ActionDialog
      action={reverseSettlementAction.bind(null, slug)}
      trigger={t("reverse")}
      title={t("reverseTitle")}
      description={t("reverseHint")}
      submit={t("reverse")}
      pending={t("working")}
      done={t("reversed")}
      destructive
    >
      {(errors) => (
        <>
          <input type="hidden" name="settlementId" value={settlementId} />
          <ReasonField name="reason" label={t("reason")} errors={errors} required />
        </>
      )}
    </ActionDialog>
  );
}

// --- Rule sets ---------------------------------------------------------------------------------------

export function CopyRuleSetDialog({ slug, ruleSetId, label }: { slug: string; ruleSetId: string; label: string }) {
  const t = useTranslations("settlements.rules");
  return (
    <ActionDialog
      action={copyRuleSetAction.bind(null, slug)}
      trigger={
        <>
          <CopyIcon aria-hidden />
          {t("copy")}
          <span className="sr-only"> {label}</span>
        </>
      }
      title={t("copyTitle", { name: label })}
      description={t("copyHint")}
      submit={t("copy")}
      pending={t("saving")}
      done={t("copied")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="ruleSetId" value={ruleSetId} />
          <NameFields errors={errors} />
        </>
      )}
    </ActionDialog>
  );
}

export function ActivateRuleSetButton({
  slug,
  ruleSetId,
  version,
  label,
}: {
  slug: string;
  ruleSetId: string;
  version: number;
  label: string;
}) {
  const t = useTranslations("settlements.rules");
  return (
    <ConfirmAction
      action={() => activateRuleSetAction(slug, ruleSetId, version)}
      trigger={
        <>
          {t("activate")}
          <span className="sr-only"> {label}</span>
        </>
      }
      title={t("activateTitle", { name: label })}
      body={t("activateBody")}
      confirm={t("activate")}
      pending={t("saving")}
      done={t("activated")}
    />
  );
}

export type RulesDefaults = {
  firstYears: number;
  firstMonths: string;
  laterMonths: string;
  excludedUnpaidLeaveThresholdDays: number;
  noticeDaysEmployee: number;
  noticeDaysEmployer: number;
  factors: Record<string, { minYears: number; factor: string }[]>;
};

export function AddVersionDialog({
  slug,
  ruleSetId,
  today,
  defaults,
  label,
}: {
  slug: string;
  ruleSetId: string;
  today: string;
  defaults: RulesDefaults;
  label: string;
}) {
  const t = useTranslations("settlements.rules");
  const te = useTranslations("employees.exitTypes");
  return (
    <ActionDialog
      action={addRuleVersionAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("addVersion")}
          <span className="sr-only"> {label}</span>
        </>
      }
      title={t("addVersionTitle", { name: label })}
      description={t("addVersionHint")}
      submit={t("save")}
      pending={t("saving")}
      done={t("versionAdded")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="ruleSetId" value={ruleSetId} />
          <TextField
            name="effectiveFrom"
            type="date"
            dir="ltr"
            label={t("effectiveFrom")}
            required
            min={today}
            defaultValue={today}
            errors={errors("effectiveFrom")}
          />
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField
              name="firstYears"
              label={t("firstYears")}
              inputMode="numeric"
              dir="ltr"
              required
              defaultValue={String(defaults.firstYears)}
              errors={errors("firstYears")}
            />
            <TextField
              name="firstMonths"
              label={t("firstMonths")}
              inputMode="decimal"
              dir="ltr"
              required
              defaultValue={defaults.firstMonths}
              errors={errors("firstMonths")}
            />
            <TextField
              name="laterMonths"
              label={t("laterMonths")}
              inputMode="decimal"
              dir="ltr"
              required
              defaultValue={defaults.laterMonths}
              errors={errors("laterMonths")}
            />
            <TextField
              name="excludedUnpaidLeaveThresholdDays"
              label={t("threshold")}
              inputMode="numeric"
              dir="ltr"
              required
              defaultValue={String(defaults.excludedUnpaidLeaveThresholdDays)}
              errors={errors("excludedUnpaidLeaveThresholdDays")}
            />
            <TextField
              name="noticeDaysEmployee"
              label={t("noticeEmployee")}
              inputMode="numeric"
              dir="ltr"
              required
              defaultValue={String(defaults.noticeDaysEmployee)}
              errors={errors("noticeDaysEmployee")}
            />
            <TextField
              name="noticeDaysEmployer"
              label={t("noticeEmployer")}
              inputMode="numeric"
              dir="ltr"
              required
              defaultValue={String(defaults.noticeDaysEmployer)}
              errors={errors("noticeDaysEmployer")}
            />
          </div>
          <fieldset className="flex flex-col gap-3">
            <legend className="font-medium">{t("factors")}</legend>
            <p className="text-caption text-muted-foreground">{t("factorsHint")}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {EXIT_TYPES.map((type) => (
                <TextField
                  key={type}
                  name={`factor_${type}`}
                  label={te(type)}
                  dir="ltr"
                  required
                  defaultValue={formatFactorSteps(defaults.factors[type] ?? [{ minYears: 0, factor: "1" }])}
                  errors={errors(`factor_${type}`)}
                />
              ))}
            </div>
          </fieldset>
        </>
      )}
    </ActionDialog>
  );
}
