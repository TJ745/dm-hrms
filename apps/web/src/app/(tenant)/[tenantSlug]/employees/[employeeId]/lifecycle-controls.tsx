"use client";

import { Textarea } from "@dmhr/ui/components/textarea";
import { Field } from "@dmhr/ui/components/field";
import { useTranslations } from "next-intl";
import { useId, useMemo, useState } from "react";
import { ConfirmAction } from "@/components/confirm-action";
import { type Errors, SelectField } from "../../organization/org-ui";
import {
  confirmationAction,
  employmentChangeAction,
  exitAction,
  probationExtensionAction,
  rehireAction,
  renewContractAction,
  withdrawChangeAction,
} from "../actions";
import {
  type ContractDefaults,
  ContractFields,
  type PlacementChoices,
  type PlacementDefaults,
  PlacementFields,
} from "../employee-fields";
import { ActionDialog, DateField } from "../form-kit";

const EXIT_TYPES = [
  "resignation",
  "termination",
  "termination_art80",
  "contract_expiry",
  "mutual_agreement",
  "death",
  "disability",
  "other",
] as const;

function NoteField({ errors, required, label }: { errors: Errors; required?: boolean; label: string }) {
  const id = useId();
  return (
    <Field id={id} label={label} errors={errors("note")} required={required}>
      {(control) => <Textarea name="note" rows={3} maxLength={1000} {...control} />}
    </Field>
  );
}

/**
 * One key per dialog opening: a submission that starts a workflow is idempotent (API §2.5), so
 * a double submit can't start two approvals.
 */
function useIdempotencyKey() {
  return useMemo(() => crypto.randomUUID(), []);
}

export function ConfirmationDialog({ slug, employeeId, today }: { slug: string; employeeId: string; today: string }) {
  const t = useTranslations("employees.lifecycle");
  const key = useIdempotencyKey();
  return (
    <ActionDialog
      action={confirmationAction.bind(null, slug)}
      trigger={t("confirm")}
      title={t("confirmTitle")}
      description={t("confirmHint")}
      submit={t("submitForApproval")}
      pending={t("submitting")}
      done={t("submitted")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <input type="hidden" name="idempotencyKey" value={key} />
          <DateField
            name="effectiveDate"
            label={t("confirmDate")}
            required
            defaultValue={today}
            errors={errors("effectiveDate")}
          />
          <NoteField errors={errors} label={t("note")} />
        </>
      )}
    </ActionDialog>
  );
}

export function ExtensionDialog({
  slug,
  employeeId,
  probationEndDate,
  probationEndLabel,
  maxEndDate,
}: {
  slug: string;
  employeeId: string;
  probationEndDate: string;
  /** The current end, formatted on the server in the reader's language. */
  probationEndLabel: string;
  maxEndDate: string;
}) {
  const t = useTranslations("employees.lifecycle");
  const key = useIdempotencyKey();
  return (
    <ActionDialog
      action={probationExtensionAction.bind(null, slug)}
      trigger={t("extend")}
      title={t("extendTitle")}
      description={t("extendHint", { date: probationEndLabel })}
      submit={t("submitForApproval")}
      pending={t("submitting")}
      done={t("submitted")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <input type="hidden" name="idempotencyKey" value={key} />
          <DateField
            name="newEndDate"
            label={t("newEndDate")}
            required
            min={probationEndDate}
            max={maxEndDate}
            errors={errors("newEndDate")}
          />
          <NoteField errors={errors} required label={t("reason")} />
        </>
      )}
    </ActionDialog>
  );
}

/** Resignation or termination (D45): approved through the workflow, then applied on its dates. */
export function ExitDialog({ slug, employeeId, today }: { slug: string; employeeId: string; today: string }) {
  const t = useTranslations("employees.lifecycle");
  const tx = useTranslations("employees.exitTypes");
  const key = useIdempotencyKey();
  const [kind, setKind] = useState<"resignation" | "termination">("resignation");
  const types = EXIT_TYPES.filter((v) => (kind === "resignation" ? v === "resignation" : v !== "resignation"));
  const reasonId = useId();
  return (
    <ActionDialog
      action={exitAction.bind(null, slug)}
      trigger={t("exit")}
      triggerVariant="outline"
      title={t("exitTitle")}
      description={t("exitHint")}
      submit={t("submitForApproval")}
      pending={t("submitting")}
      done={t("submitted")}
      wide
      destructive
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <input type="hidden" name="idempotencyKey" value={key} />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              name="kind"
              label={t("exitKind")}
              required
              options={[
                { value: "resignation", label: t("kinds.resignation") },
                { value: "termination", label: t("kinds.termination") },
              ]}
              defaultValue={kind}
              onChange={(v) => setKind(v as typeof kind)}
              errors={errors("kind")}
            />
            <SelectField
              key={kind}
              name="exitType"
              label={t("exitType")}
              required
              options={types.map((v) => ({ value: v, label: tx(v) }))}
              defaultValue={types.length === 1 ? types[0] : ""}
              errors={errors("exitType")}
            />
            <DateField
              name="noticeGivenOn"
              label={t("noticeGivenOn")}
              required
              defaultValue={today}
              errors={errors("noticeGivenOn")}
            />
            <span />
            <DateField name="lastWorkingDay" label={t("lastWorkingDay")} required errors={errors("lastWorkingDay")} />
            <DateField
              name="exitDate"
              label={t("exitDate")}
              hint={t("exitDateHint")}
              required
              errors={errors("exitDate")}
            />
          </div>
          <Field id={reasonId} label={t("reason")} errors={errors("reason")} required>
            {(control) => <Textarea name="reason" rows={3} maxLength={1000} {...control} />}
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

/** Promotion or transfer: a new employment record from a date, after approval (D45). */
export function ChangeDialog({
  slug,
  employeeId,
  choices,
  current,
  today,
}: {
  slug: string;
  employeeId: string;
  choices: PlacementChoices;
  current: PlacementDefaults;
  today: string;
}) {
  const t = useTranslations("employees.lifecycle");
  return (
    <ActionDialog
      action={employmentChangeAction.bind(null, slug)}
      trigger={t("change")}
      title={t("changeTitle")}
      description={t("changeHint")}
      submit={t("submitForApproval")}
      pending={t("submitting")}
      done={t("submitted")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              name="type"
              label={t("changeType")}
              required
              options={[
                { value: "promotion", label: t("types.promotion") },
                { value: "transfer", label: t("types.transfer") },
              ]}
              defaultValue="transfer"
              errors={errors("type")}
            />
            <DateField
              name="effectiveDate"
              label={t("effectiveDate")}
              required
              defaultValue={today}
              errors={errors("effectiveDate")}
            />
          </div>
          <PlacementFields errors={errors} choices={choices} defaults={current} excludeManager={employeeId} />
          <NoteField errors={errors} label={t("note")} />
        </>
      )}
    </ActionDialog>
  );
}

export function WithdrawChangeButton({ slug, eventId }: { slug: string; eventId: string }) {
  const t = useTranslations("employees.lifecycle");
  return (
    <ConfirmAction
      action={() => withdrawChangeAction(slug, eventId)}
      trigger={t("withdraw")}
      title={t("withdrawTitle")}
      body={t("withdrawBody")}
      confirm={t("withdraw")}
      pending={t("withdrawing")}
      done={t("withdrawn")}
      destructive
      variant="ghost"
    />
  );
}

/** Rehire (MODULES E): a new period on the same person; the earlier ones are kept. */
export function RehireDialog({
  slug,
  employeeId,
  choices,
  previous,
  today,
}: {
  slug: string;
  employeeId: string;
  choices: PlacementChoices;
  previous: PlacementDefaults | undefined;
  today: string;
}) {
  const t = useTranslations("employees.lifecycle");
  return (
    <ActionDialog
      action={rehireAction.bind(null, slug)}
      trigger={t("rehire")}
      triggerVariant="default"
      title={t("rehireTitle")}
      description={t("rehireHint")}
      submit={t("rehire")}
      pending={t("saving")}
      done={t("rehired")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <DateField
            name="hireDate"
            label={t("rehireDate")}
            required
            defaultValue={today}
            errors={errors("hireDate")}
          />
          <PlacementFields errors={errors} choices={choices} defaults={previous} excludeManager={employeeId} />
          <ContractFields errors={errors} />
          <NoteField errors={errors} label={t("note")} />
        </>
      )}
    </ActionDialog>
  );
}

/** A renewed or changed contract from a start date; the previous one is kept as history. */
export function ContractDialog({
  slug,
  employeeId,
  today,
  current,
}: {
  slug: string;
  employeeId: string;
  today: string;
  current?: ContractDefaults;
}) {
  const t = useTranslations("employees.contracts");
  return (
    <ActionDialog
      action={renewContractAction.bind(null, slug)}
      trigger={t("renew")}
      title={t("renewTitle")}
      description={t("renewHint")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <DateField
            name="startDate"
            label={t("startDate")}
            required
            defaultValue={today}
            errors={errors("startDate")}
          />
          <ContractFields errors={errors} defaults={current} withProbation={false} />
        </>
      )}
    </ActionDialog>
  );
}
