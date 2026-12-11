"use client";

import { Button } from "@dmhr/ui/components/button";
import { Field } from "@dmhr/ui/components/field";
import { Input } from "@dmhr/ui/components/input";
import { Textarea } from "@dmhr/ui/components/textarea";
import { SI_NATIONALITY_GROUPS, WAGE_BASE_FLAGS } from "@dmhr/validation";
import { Loader2Icon, PlusIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError, type FormState, TextField } from "@/components/form";
import { ActionDialog, DateField } from "../employees/form-kit";
import { CheckboxField, CodeField, type Errors, NameFields, type Option, SelectField } from "../organization/org-ui";
import {
  addSiRateAction,
  addSiVersionAction,
  calculateRunAction,
  commitInputImportAction,
  createComponentAction,
  createInputAction,
  createRunAction,
  createStructureAction,
  deleteInputAction,
  endSiRateAction,
  lockRunAction,
  markRunPaidAction,
  overrideRunEmployeeAction,
  requestAdjustmentAction,
  requestInputUploadAction,
  reverseRunAction,
  setSalaryAction,
  setSiMembershipAction,
  submitRunAction,
  updateComponentAction,
  updateStructureAction,
  validateInputImportAction,
  withdrawAdjustmentAction,
  withdrawRunAction,
} from "./actions";

/** A reason (required), as on every payroll change that needs one. */
function ReasonField({ errors, name = "reason", label }: { errors: Errors; name?: string; label: string }) {
  const id = useId();
  return (
    <Field id={id} label={label} errors={errors(name)} required>
      {(control) => <Textarea name={name} rows={3} maxLength={500} required {...control} />}
    </Field>
  );
}

/** A month, posted as YYYY-MM. */
function PeriodField({
  errors,
  defaultValue,
  name = "period",
}: {
  errors: Errors;
  defaultValue: string;
  name?: string;
}) {
  const t = useTranslations("payroll.fields");
  return (
    <TextField
      name={name}
      type="month"
      dir="ltr"
      required
      label={t("period")}
      defaultValue={defaultValue}
      errors={errors(name)}
      className="sm:max-w-60"
    />
  );
}

function MoneyField({
  errors,
  name = "amount",
  label,
  defaultValue,
}: {
  errors: Errors;
  name?: string;
  label: string;
  defaultValue?: string;
}) {
  return (
    <TextField
      name={name}
      inputMode="decimal"
      dir="ltr"
      required
      label={label}
      defaultValue={defaultValue}
      errors={errors(name)}
      className="sm:max-w-60"
    />
  );
}

// --- Runs ------------------------------------------------------------------------------------------

export function CreateRunDialog({ slug, companyId, period }: { slug: string; companyId: string; period: string }) {
  const t = useTranslations("payroll.runs");
  return (
    <ActionDialog
      action={createRunAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("create")}
        </>
      }
      triggerVariant="default"
      title={t("createTitle")}
      description={t("createHint")}
      submit={t("create")}
      pending={t("creating")}
      done={t("created")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="companyId" value={companyId} />
          <PeriodField errors={errors} defaultValue={period} />
          <SelectField
            name="type"
            label={t("type")}
            required
            defaultValue="regular"
            options={(["regular", "off_cycle"] as const).map((x) => ({ value: x, label: t(`types.${x}`) }))}
            errors={errors("type")}
          />
          <TextField name="note" label={t("note")} maxLength={500} errors={errors("note")} />
        </>
      )}
    </ActionDialog>
  );
}

/**
 * While the worker calculates, the page refreshes itself to show the progress. One refresh at a
 * time: the next is scheduled only once the previous one has rendered. A fixed interval shorter
 * than the page's render time would start each refresh before the last one arrived, and the
 * router drops a superseded refresh, so the page would never change.
 */
export function AutoRefresh({ active, everyMs = 3000 }: { active: boolean; everyMs?: number }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  useEffect(() => {
    if (!active || refreshing) return;
    const id = window.setTimeout(() => startRefresh(() => router.refresh()), everyMs);
    return () => window.clearTimeout(id);
  }, [active, refreshing, everyMs, router]);
  return null;
}

type RunAction = (slug: string, runId: string) => Promise<FormState>;

function RunButton({
  slug,
  runId,
  action,
  name,
  destructive,
  variant = "outline",
}: {
  slug: string;
  runId: string;
  action: RunAction;
  name: "calculate" | "submit" | "withdraw" | "lock" | "paid";
  destructive?: boolean;
  variant?: React.ComponentProps<typeof Button>["variant"];
}) {
  const t = useTranslations("payroll.runActions");
  return (
    <ConfirmAction
      action={() => action(slug, runId)}
      trigger={t(`${name}.button`)}
      title={t(`${name}.title`)}
      body={t(`${name}.body`)}
      confirm={t(`${name}.button`)}
      pending={t(`${name}.pending`)}
      done={t(`${name}.done`)}
      destructive={destructive}
      variant={variant}
    />
  );
}

export function RunControls({
  slug,
  runId,
  status,
  type,
  can,
}: {
  slug: string;
  runId: string;
  status: string;
  type: "regular" | "off_cycle" | "reversal";
  can: { process: boolean; lock: boolean; submitter: boolean };
}) {
  const t = useTranslations("payroll.runActions");
  const buttons: React.ReactNode[] = [];
  if (can.process && ["draft", "calculated", "stale"].includes(status))
    buttons.push(
      <RunButton
        key="calc"
        slug={slug}
        runId={runId}
        action={calculateRunAction}
        name="calculate"
        variant={status === "calculated" ? "outline" : "default"}
      />,
    );
  if (can.process && status === "calculated")
    buttons.push(
      <RunButton key="submit" slug={slug} runId={runId} action={submitRunAction} name="submit" variant="default" />,
    );
  if (can.submitter && status === "in_review")
    buttons.push(<RunButton key="withdraw" slug={slug} runId={runId} action={withdrawRunAction} name="withdraw" />);
  if (can.lock && status === "approved")
    buttons.push(
      <RunButton key="lock" slug={slug} runId={runId} action={lockRunAction} name="lock" variant="default" />,
    );
  if (can.lock && status === "locked" && type !== "reversal")
    buttons.push(<RunButton key="paid" slug={slug} runId={runId} action={markRunPaidAction} name="paid" />);
  if (can.process && ["locked", "paid"].includes(status) && type !== "reversal")
    buttons.push(
      <ActionDialog
        key="reverse"
        action={reverseRunAction.bind(null, slug)}
        trigger={t("reverse.button")}
        title={t("reverse.title")}
        description={t("reverse.body")}
        submit={t("reverse.button")}
        pending={t("reverse.pending")}
        done={t("reverse.done")}
        destructive
      >
        {(errors) => (
          <>
            <input type="hidden" name="runId" value={runId} />
            <ReasonField errors={errors} label={t("reverse.reason")} />
          </>
        )}
      </ActionDialog>,
    );
  if (buttons.length === 0) return null;
  return <div className="flex flex-wrap gap-2">{buttons}</div>;
}

export function OverrideDialog({
  slug,
  runId,
  employeeId,
  current,
}: {
  slug: string;
  runId: string;
  employeeId: string;
  current: string | null;
}) {
  const t = useTranslations("payroll.override");
  return (
    <ActionDialog
      action={overrideRunEmployeeAction.bind(null, slug)}
      trigger={t("button")}
      title={t("title")}
      description={t("body")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="runId" value={runId} />
          <input type="hidden" name="employeeId" value={employeeId} />
          <Field id="override-reason" label={t("reason")} errors={errors("reason")} required>
            {(control) => (
              <Textarea name="reason" rows={3} maxLength={500} required defaultValue={current ?? ""} {...control} />
            )}
          </Field>
        </>
      )}
    </ActionDialog>
  );
}

// --- Inputs ----------------------------------------------------------------------------------------

export function AddInputDialog({
  slug,
  companyId,
  period,
  runId,
  employees,
  components,
}: {
  slug: string;
  companyId: string;
  period: string;
  runId?: string;
  employees: Option[];
  components: Option[];
}) {
  const t = useTranslations("payroll.inputs");
  return (
    <ActionDialog
      action={createInputAction.bind(null, slug)}
      trigger={
        <>
          <PlusIcon aria-hidden />
          {t("add")}
        </>
      }
      triggerVariant="default"
      title={t("addTitle")}
      submit={t("add")}
      pending={t("saving")}
      done={t("added")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="companyId" value={companyId} />
          <input type="hidden" name="period" value={period} />
          {runId ? <input type="hidden" name="runId" value={runId} /> : null}
          <SelectField
            name="employeeId"
            label={t("employee")}
            required
            options={employees}
            errors={errors("employeeId")}
          />
          <SelectField
            name="componentId"
            label={t("component")}
            required
            options={components}
            errors={errors("componentId")}
          />
          <MoneyField errors={errors} label={t("amount")} />
          <TextField name="note" label={t("note")} maxLength={500} errors={errors("note")} />
        </>
      )}
    </ActionDialog>
  );
}

export function DeleteInputButton({ slug, inputId, label }: { slug: string; inputId: string; label: string }) {
  const t = useTranslations("payroll.inputs");
  return (
    <ConfirmAction
      action={() => deleteInputAction(slug, inputId)}
      trigger={
        <>
          <Trash2Icon aria-hidden />
          <span className="sr-only">{t("delete", { name: label })}</span>
        </>
      }
      title={t("deleteTitle")}
      body={t("deleteBody", { name: label })}
      confirm={t("deleteConfirm")}
      pending={t("deleting")}
      done={t("deleted")}
      destructive
      variant="ghost"
    />
  );
}

const IMPORT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

type ImportIssue = { row: number; column: string | null; key: string };

/** Excel import: upload, dry run, then commit (nothing is written until the commit). */
export function ImportInputs({
  slug,
  companyId,
  period,
  templateHref,
}: {
  slug: string;
  companyId: string;
  period: string;
  templateHref: string;
}) {
  const t = useTranslations("payroll.import");
  const te = useTranslations();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<FormState>(null);
  const [batch, setBatch] = useState<{ id: string; rows: number; errors: ImportIssue[] } | null>(null);
  const fileId = useId();
  const validate = (form: HTMLFormElement) =>
    start(async () => {
      setBatch(null);
      const file = new FormData(form).get("file");
      if (!(file instanceof File) || file.size === 0 || file.type !== IMPORT_TYPE) {
        setState({ ok: false, error: { code: "VALIDATION", messageKey: "errors.validation.importType" } });
        return;
      }
      const upload = await requestInputUploadAction(slug, {
        fileName: file.name.slice(0, 200),
        contentType: file.type,
        size: file.size,
      });
      if (!upload.ok) return setState(upload);
      const put = await fetch(upload.data.uploadUrl, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": file.type },
      }).catch(() => null);
      if (!put?.ok) return setState({ ok: false, error: { code: "UPLOAD", messageKey: "documents.upload.failed" } });
      const result = await validateInputImportAction(slug, { fileId: upload.data.fileId, companyId, period });
      if (!result.ok) return setState(result);
      setState(null);
      setBatch({ id: result.data.batchId, rows: result.data.summary.rows, errors: result.data.summary.errors });
    });
  const commit = () =>
    start(async () => {
      if (!batch) return;
      const result = await commitInputImportAction(slug, batch.id);
      if (!result.ok) return setState(result);
      toast.success(t("committed", { count: result.data.created }));
      setBatch(null);
      router.refresh();
    });
  return (
    <section aria-labelledby={`${fileId}-h`} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h2 id={`${fileId}-h`} className="text-h3 font-semibold">
        {t("title")}
      </h2>
      <p className="text-muted-foreground">
        {t("hint")}{" "}
        <a className="underline" href={templateHref}>
          {t("template")}
        </a>
      </p>
      <FormError state={state} />
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          validate(e.currentTarget);
        }}
      >
        <Field id={fileId} label={t("file")}>
          {(control) => <Input type="file" name="file" accept=".xlsx" {...control} />}
        </Field>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
          {t("validate")}
        </Button>
      </form>
      {batch ? (
        batch.errors.length > 0 ? (
          <div role="alert" className="flex flex-col gap-1">
            <p className="font-medium text-danger">{t("errors", { count: batch.errors.length })}</p>
            <ul className="list-inside list-disc">
              {batch.errors.slice(0, 50).map((e) => (
                <li key={`${e.row}-${e.column}-${e.key}`}>
                  {t("issue", { row: e.row, column: e.column ?? "-" })} {te(e.key)}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p>{t("ready", { count: batch.rows })}</p>
            <Button onClick={commit} disabled={pending}>
              {t("commit")}
            </Button>
          </div>
        )
      ) : null}
    </section>
  );
}

// --- Adjustments -------------------------------------------------------------------------------------

export function RequestAdjustmentDialog({
  slug,
  employeeId,
  period,
  components,
  originRunId,
}: {
  slug: string;
  employeeId: string;
  period: string;
  components: Option[];
  originRunId?: string;
}) {
  const t = useTranslations("payroll.adjustments");
  return (
    <ActionDialog
      action={requestAdjustmentAction.bind(null, slug)}
      trigger={t("request")}
      title={t("requestTitle")}
      description={t("requestHint")}
      submit={t("request")}
      pending={t("saving")}
      done={t("requested")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          {originRunId ? <input type="hidden" name="originRunId" value={originRunId} /> : null}
          <SelectField
            name="componentId"
            label={t("component")}
            required
            options={components}
            errors={errors("componentId")}
          />
          <PeriodField errors={errors} defaultValue={period} />
          <MoneyField errors={errors} label={t("amount")} />
          <ReasonField errors={errors} label={t("reason")} />
        </>
      )}
    </ActionDialog>
  );
}

export function WithdrawAdjustmentButton({ slug, adjustmentId }: { slug: string; adjustmentId: string }) {
  const t = useTranslations("payroll.adjustments");
  return (
    <ConfirmAction
      action={() => withdrawAdjustmentAction(slug, adjustmentId)}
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

// --- Components and structures -------------------------------------------------------------------------

export type ComponentDefaults = {
  id: string;
  nameAr: string;
  nameEn: string;
  kind: "earning" | "deduction";
  nature: "fixed" | "variable";
  inBasic: boolean;
  inFixedGross: boolean;
  inContributory: boolean;
  inEos: boolean;
  inEncashment: boolean;
  inLoanCap: boolean;
  prorate: boolean;
  payslipOrder: number;
  active: boolean;
  version: number;
};

function ComponentFields({
  errors,
  d,
  fixedEarning,
}: {
  errors: Errors;
  d?: ComponentDefaults;
  fixedEarning: boolean;
}) {
  const t = useTranslations("payroll.components");
  return (
    <>
      <NameFields errors={errors} defaults={d} />
      {fixedEarning ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">{t("bases")}</legend>
          <p className="text-caption text-muted-foreground">{t("basesHint")}</p>
          {WAGE_BASE_FLAGS.map((f) => (
            <CheckboxField key={f} name={f} label={t(`flags.${f}`)} defaultChecked={d ? d[f] : false} />
          ))}
        </fieldset>
      ) : null}
      <CheckboxField
        name="prorate"
        label={t("prorate")}
        hint={t("prorateHint")}
        defaultChecked={d ? d.prorate : true}
      />
      <TextField
        name="payslipOrder"
        inputMode="numeric"
        dir="ltr"
        required
        label={t("order")}
        defaultValue={String(d?.payslipOrder ?? 100)}
        errors={errors("payslipOrder")}
        className="sm:max-w-40"
      />
    </>
  );
}

export function CreateComponentDialog({ slug, companyId }: { slug: string; companyId: string }) {
  const t = useTranslations("payroll.components");
  const [kind, setKind] = useState("earning");
  const [nature, setNature] = useState("fixed");
  return (
    <ActionDialog
      action={createComponentAction.bind(null, slug)}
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
          <div className="grid gap-4 sm:grid-cols-3">
            <CodeField errors={errors} />
            <SelectField
              name="kind"
              label={t("kind")}
              required
              defaultValue={kind}
              onChange={setKind}
              options={(["earning", "deduction"] as const).map((x) => ({ value: x, label: t(`kinds.${x}`) }))}
              errors={errors("kind")}
            />
            <SelectField
              name="nature"
              label={t("nature")}
              required
              defaultValue={nature}
              onChange={setNature}
              options={(["fixed", "variable"] as const).map((x) => ({ value: x, label: t(`natures.${x}`) }))}
              errors={errors("nature")}
            />
          </div>
          <ComponentFields errors={errors} fixedEarning={kind === "earning" && nature === "fixed"} />
        </>
      )}
    </ActionDialog>
  );
}

export function EditComponentDialog({
  slug,
  component,
  label,
}: {
  slug: string;
  component: ComponentDefaults;
  label: string;
}) {
  const t = useTranslations("payroll.components");
  return (
    <ActionDialog
      action={updateComponentAction.bind(null, slug)}
      trigger={
        <>
          {t("edit")}
          <span className="sr-only"> {label}</span>
        </>
      }
      title={t("editTitle", { name: label })}
      description={t("editHint")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="componentId" value={component.id} />
          <input type="hidden" name="expectedVersion" value={component.version} />
          <ComponentFields
            errors={errors}
            d={component}
            fixedEarning={component.kind === "earning" && component.nature === "fixed"}
          />
          <CheckboxField name="active" label={t("activeLabel")} defaultChecked={component.active} />
        </>
      )}
    </ActionDialog>
  );
}

export type StructureDefaults = {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  active: boolean;
  version: number;
  lines: { componentId: string; calc: "amount" | "percent"; percent: number | null; ofComponentId: string | null }[];
};

type LineRow = { key: number; componentId: string; calc: "amount" | "percent"; percent: string; ofComponentId: string };

function StructureLines({
  errors,
  components,
  initial,
}: {
  errors: Errors;
  components: Option[];
  initial?: StructureDefaults["lines"];
}) {
  const t = useTranslations("payroll.structures");
  const [rows, setRows] = useState<LineRow[]>(
    (initial && initial.length > 0
      ? initial
      : [{ componentId: "", calc: "amount" as const, percent: null, ofComponentId: null }]
    ).map((l, i) => ({
      key: i,
      componentId: l.componentId,
      calc: l.calc,
      percent: l.percent === null ? "" : String(l.percent),
      ofComponentId: l.ofComponentId ?? "",
    })),
  );
  const update = (key: number, patch: Partial<LineRow>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 font-medium">{t("lines")}</legend>
      {(errors("lines")?.length ?? 0) > 0 ? (
        <p role="alert" className="text-danger">
          {errors("lines")?.join(" ")}
        </p>
      ) : null}
      {rows.map((r, i) => (
        <div key={r.key} className="grid items-end gap-2 rounded-md border p-3 sm:grid-cols-[2fr_1fr_1fr_2fr_auto]">
          <SelectField
            name={`lines.${i}.componentId`}
            label={t("component")}
            required
            defaultValue={r.componentId}
            options={components}
            onChange={(v) => update(r.key, { componentId: v })}
          />
          <SelectField
            name={`lines.${i}.calc`}
            label={t("calc")}
            required
            defaultValue={r.calc}
            options={(["amount", "percent"] as const).map((x) => ({ value: x, label: t(`calcs.${x}`) }))}
            onChange={(v) => update(r.key, { calc: v as LineRow["calc"] })}
          />
          {r.calc === "percent" ? (
            <>
              <TextField
                name={`lines.${i}.percent`}
                label={t("percent")}
                inputMode="decimal"
                dir="ltr"
                defaultValue={r.percent}
              />
              <SelectField
                name={`lines.${i}.ofComponentId`}
                label={t("of")}
                defaultValue={r.ofComponentId}
                options={components}
              />
            </>
          ) : (
            <>
              <span />
              <span />
            </>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
            disabled={rows.length === 1}
          >
            <Trash2Icon aria-hidden />
            <span className="sr-only">{t("removeLine")}</span>
          </Button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            setRows((rs) => [
              ...rs,
              {
                key: Math.max(...rs.map((x) => x.key)) + 1,
                componentId: "",
                calc: "amount",
                percent: "",
                ofComponentId: "",
              },
            ])
          }
        >
          <PlusIcon aria-hidden />
          {t("addLine")}
        </Button>
      </div>
    </fieldset>
  );
}

export function CreateStructureDialog({
  slug,
  companyId,
  components,
}: {
  slug: string;
  companyId: string;
  components: Option[];
}) {
  const t = useTranslations("payroll.structures");
  return (
    <ActionDialog
      action={createStructureAction.bind(null, slug)}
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
          <CodeField errors={errors} />
          <NameFields errors={errors} />
          <StructureLines errors={errors} components={components} />
        </>
      )}
    </ActionDialog>
  );
}

export function EditStructureDialog({
  slug,
  structure,
  components,
  label,
}: {
  slug: string;
  structure: StructureDefaults;
  components: Option[];
  label: string;
}) {
  const t = useTranslations("payroll.structures");
  return (
    <ActionDialog
      action={updateStructureAction.bind(null, slug)}
      trigger={
        <>
          {t("edit")}
          <span className="sr-only"> {label}</span>
        </>
      }
      title={t("editTitle", { name: label })}
      description={t("editHint")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="structureId" value={structure.id} />
          <input type="hidden" name="expectedVersion" value={structure.version} />
          <NameFields errors={errors} defaults={structure} />
          <StructureLines errors={errors} components={components} initial={structure.lines} />
          <CheckboxField name="active" label={t("activeLabel")} defaultChecked={structure.active} />
        </>
      )}
    </ActionDialog>
  );
}

// --- Social insurance ---------------------------------------------------------------------------------

export function AddSiVersionDialog({ slug, schemeId, today }: { slug: string; schemeId: string; today: string }) {
  const t = useTranslations("payroll.si");
  return (
    <ActionDialog
      action={addSiVersionAction.bind(null, slug)}
      trigger={t("addVersion")}
      title={t("addVersionTitle")}
      description={t("addVersionHint")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="schemeId" value={schemeId} />
          <DateField
            name="effectiveFrom"
            label={t("effectiveFrom")}
            defaultValue={today}
            required
            errors={errors("effectiveFrom")}
          />
          <MoneyField errors={errors} name="ceiling" label={t("ceiling")} />
          <MoneyField errors={errors} name="floor" label={t("floor")} />
          <CheckboxField name="prorate" label={t("prorate")} hint={t("prorateHint")} />
        </>
      )}
    </ActionDialog>
  );
}

export function AddSiRateDialog({ slug, schemeId, today }: { slug: string; schemeId: string; today: string }) {
  const t = useTranslations("payroll.si");
  return (
    <ActionDialog
      action={addSiRateAction.bind(null, slug)}
      trigger={t("addRate")}
      title={t("addRateTitle")}
      description={t("addRateHint")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="schemeId" value={schemeId} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="branchCode" label={t("branch")} dir="ltr" required errors={errors("branchCode")} />
            <SelectField
              name="nationalityGroup"
              label={t("group")}
              required
              defaultValue="saudi"
              options={SI_NATIONALITY_GROUPS.map((g) => ({ value: g, label: t(`groups.${g}`) }))}
              errors={errors("nationalityGroup")}
            />
            <DateField name="cohortFrom" label={t("cohortFrom")} errors={errors("cohortFrom")} />
            <DateField name="cohortTo" label={t("cohortTo")} errors={errors("cohortTo")} />
            <TextField
              name="employeeRate"
              label={t("employeeRate")}
              inputMode="decimal"
              dir="ltr"
              required
              errors={errors("employeeRate")}
            />
            <TextField
              name="employerRate"
              label={t("employerRate")}
              inputMode="decimal"
              dir="ltr"
              required
              errors={errors("employerRate")}
            />
            <DateField
              name="effectiveFrom"
              label={t("effectiveFrom")}
              defaultValue={today}
              required
              errors={errors("effectiveFrom")}
            />
          </div>
        </>
      )}
    </ActionDialog>
  );
}

export function EndSiRateDialog({ slug, rateId, today }: { slug: string; rateId: string; today: string }) {
  const t = useTranslations("payroll.si");
  return (
    <ActionDialog
      action={endSiRateAction.bind(null, slug)}
      trigger={t("endRate")}
      title={t("endRateTitle")}
      submit={t("endRate")}
      pending={t("saving")}
      done={t("saved")}
      triggerVariant="ghost"
    >
      {(errors) => (
        <>
          <input type="hidden" name="rateId" value={rateId} />
          <DateField
            name="effectiveTo"
            label={t("effectiveTo")}
            defaultValue={today}
            required
            errors={errors("effectiveTo")}
          />
        </>
      )}
    </ActionDialog>
  );
}

// --- Salary (D58) -------------------------------------------------------------------------------------

export type SalaryChoices = {
  structures: { id: string; label: string; lines: StructureDefaults["lines"] }[];
  components: Option[];
};

export function SetSalaryDialog({
  slug,
  employeeId,
  today,
  choices,
  current,
}: {
  slug: string;
  employeeId: string;
  today: string;
  choices: SalaryChoices;
  current: { componentId: string; amount: string }[];
}) {
  const t = useTranslations("payroll.salary");
  const [structureId, setStructureId] = useState("");
  const structure = choices.structures.find((s) => s.id === structureId) ?? null;
  // Amount lines are entered; a structure's percentage lines are computed by the server.
  const rows = structure
    ? structure.lines.map((l) => ({
        componentId: l.componentId,
        calc: l.calc,
        percent: l.percent,
        of: l.ofComponentId,
      }))
    : (current.length > 0 ? current : [{ componentId: "", amount: "" }]).map((c) => ({
        componentId: c.componentId,
        calc: "amount" as const,
        percent: null,
        of: null,
      }));
  const label = (id: string) => choices.components.find((c) => c.value === id)?.label ?? "";
  const [extra, setExtra] = useState(0);
  return (
    <ActionDialog
      action={setSalaryAction.bind(null, slug)}
      trigger={t("set")}
      triggerVariant="default"
      title={t("setTitle")}
      description={t("setHint")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <DateField
            name="effectiveFrom"
            label={t("effectiveFrom")}
            defaultValue={today}
            required
            errors={errors("effectiveFrom")}
          />
          <SelectField
            name="structureId"
            label={t("structure")}
            noneLabel={t("noStructure")}
            options={choices.structures.map((s) => ({ value: s.id, label: s.label }))}
            onChange={(v) => setStructureId(v === "__none" ? "" : v)}
            errors={errors("structureId")}
          />
          <fieldset className="flex flex-col gap-3" key={structureId}>
            <legend className="mb-1 font-medium">{t("lines")}</legend>
            {(errors("lines")?.length ?? 0) > 0 ? (
              <p role="alert" className="text-danger">
                {errors("lines")?.join(" ")}
              </p>
            ) : null}
            {rows.map((r, i) =>
              structure ? (
                <div key={r.componentId} className="grid items-end gap-2 sm:grid-cols-2">
                  <input type="hidden" name={`lines.${i}.componentId`} value={r.componentId} />
                  <span className="pb-2">{label(r.componentId)}</span>
                  {r.calc === "percent" ? (
                    <span className="pb-2 text-muted-foreground">
                      {t("percentOf", { percent: r.percent ?? 0, of: label(r.of ?? "") })}
                    </span>
                  ) : (
                    <TextField name={`lines.${i}.amount`} label={t("amount")} inputMode="decimal" dir="ltr" required />
                  )}
                  {r.calc === "percent" ? <input type="hidden" name={`lines.${i}.amount`} value="0" /> : null}
                </div>
              ) : (
                <div key={i} className="grid items-end gap-2 sm:grid-cols-2">
                  <SelectField
                    name={`lines.${i}.componentId`}
                    label={t("component")}
                    defaultValue={r.componentId}
                    options={choices.components}
                  />
                  <TextField
                    name={`lines.${i}.amount`}
                    label={t("amount")}
                    inputMode="decimal"
                    dir="ltr"
                    defaultValue={current[i]?.amount ?? ""}
                  />
                </div>
              ),
            )}
            {structure
              ? null
              : Array.from({ length: extra }, (_, k) => {
                  const i = rows.length + k;
                  return (
                    <div key={`x${i}`} className="grid items-end gap-2 sm:grid-cols-2">
                      <SelectField
                        name={`lines.${i}.componentId`}
                        label={t("component")}
                        options={choices.components}
                      />
                      <TextField name={`lines.${i}.amount`} label={t("amount")} inputMode="decimal" dir="ltr" />
                    </div>
                  );
                })}
            {structure ? null : (
              <div>
                <Button type="button" variant="outline" size="sm" onClick={() => setExtra((n) => n + 1)}>
                  <PlusIcon aria-hidden />
                  {t("addLine")}
                </Button>
              </div>
            )}
          </fieldset>
          <ReasonField errors={errors} label={t("reason")} />
        </>
      )}
    </ActionDialog>
  );
}

export function SiMembershipDialog({
  slug,
  employeeId,
  registeredOn,
  exempt,
}: {
  slug: string;
  employeeId: string;
  registeredOn: string | null;
  exempt: boolean;
}) {
  const t = useTranslations("payroll.siMember");
  return (
    <ActionDialog
      action={setSiMembershipAction.bind(null, slug)}
      trigger={t("edit")}
      title={t("title")}
      description={t("hint")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="employeeId" value={employeeId} />
          <DateField
            name="siRegisteredOn"
            label={t("registeredOn")}
            defaultValue={registeredOn ?? ""}
            errors={errors("siRegisteredOn")}
          />
          <CheckboxField name="siExempt" label={t("exempt")} hint={t("exemptHint")} defaultChecked={exempt} />
        </>
      )}
    </ActionDialog>
  );
}
