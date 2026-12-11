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
import { Textarea } from "@dmhr/ui/components/textarea";
import { LOAN_CAP_POLICIES, LOAN_KINDS } from "@dmhr/validation";
import { Loader2Icon, PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError, type FormState, TextField, useFieldErrors } from "@/components/form";
import { ActionDialog } from "../employees/form-kit";
import { CheckboxField, CodeField, type Errors, NameFields, SelectField } from "../organization/org-ui";
import {
  createLoanTypeAction,
  disburseLoanAction,
  requestConsentUploadAction,
  requestLoanAction,
  requestLoanChangeAction,
  updateLoanTypeAction,
  withdrawLoanAction,
} from "./actions";

const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const FILE_MAX = 20 * 1024 * 1024;

export type LoanTypeDefaults = {
  id: string;
  code: string;
  kind: "loan" | "advance";
  nameAr: string;
  nameEn: string;
  maxAmount: string | null;
  maxSalaryMultiple: string | null;
  maxInstallments: number;
  minServiceMonths: number;
  maxConcurrent: number;
  capPolicy: "block" | "allow_with_consent";
  active: boolean;
  version: number;
};

function TypeFields({ errors, d }: { errors: Errors; d?: LoanTypeDefaults }) {
  const t = useTranslations("loans.types");
  return (
    <>
      <NameFields errors={errors} defaults={d} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="maxAmount"
          label={t("maxAmount")}
          hint={t("optional")}
          inputMode="decimal"
          dir="ltr"
          defaultValue={d?.maxAmount ?? ""}
          errors={errors("maxAmount")}
        />
        <TextField
          name="maxSalaryMultiple"
          label={t("maxSalaryMultiple")}
          hint={t("multipleHint")}
          inputMode="decimal"
          dir="ltr"
          defaultValue={d?.maxSalaryMultiple ?? ""}
          errors={errors("maxSalaryMultiple")}
        />
        <TextField
          name="maxInstallments"
          label={t("maxInstallments")}
          inputMode="numeric"
          dir="ltr"
          required
          defaultValue={String(d?.maxInstallments ?? 12)}
          errors={errors("maxInstallments")}
        />
        <TextField
          name="minServiceMonths"
          label={t("minServiceMonths")}
          inputMode="numeric"
          dir="ltr"
          required
          defaultValue={String(d?.minServiceMonths ?? 0)}
          errors={errors("minServiceMonths")}
        />
        <TextField
          name="maxConcurrent"
          label={t("maxConcurrent")}
          inputMode="numeric"
          dir="ltr"
          required
          defaultValue={String(d?.maxConcurrent ?? 1)}
          errors={errors("maxConcurrent")}
        />
        <SelectField
          name="capPolicy"
          label={t("capPolicy")}
          hint={t("capPolicyHint")}
          required
          defaultValue={d?.capPolicy ?? "block"}
          options={LOAN_CAP_POLICIES.map((p) => ({ value: p, label: t(`capPolicies.${p}`) }))}
          errors={errors("capPolicy")}
        />
      </div>
    </>
  );
}

export function CreateLoanTypeDialog({ slug, companyId }: { slug: string; companyId: string }) {
  const t = useTranslations("loans.types");
  return (
    <ActionDialog
      action={createLoanTypeAction.bind(null, slug)}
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
              name="kind"
              label={t("kind")}
              required
              defaultValue="loan"
              options={LOAN_KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))}
              errors={errors("kind")}
            />
          </div>
          <TypeFields errors={errors} />
        </>
      )}
    </ActionDialog>
  );
}

export function EditLoanTypeDialog({ slug, type, label }: { slug: string; type: LoanTypeDefaults; label: string }) {
  const t = useTranslations("loans.types");
  return (
    <ActionDialog
      action={updateLoanTypeAction.bind(null, slug)}
      trigger={
        <>
          {t("edit")}
          <span className="sr-only"> {label}</span>
        </>
      }
      title={t("editTitle", { name: label })}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
      wide
    >
      {(errors) => (
        <>
          <input type="hidden" name="loanTypeId" value={type.id} />
          <input type="hidden" name="expectedVersion" value={type.version} />
          <TypeFields errors={errors} d={type} />
          <CheckboxField name="active" label={t("activeLabel")} defaultChecked={type.active} />
        </>
      )}
    </ActionDialog>
  );
}

export type RequestOptions = {
  employeeId: string;
  types: LoanTypeDefaults[];
  capPercent: number;
  loanCapWage: string | null;
  earliestPeriod: string;
};

/**
 * A loan or advance request (MODULES K): for oneself, or on an employee's behalf (`onBehalf`).
 * The first installment is shown against the cap as it's typed (LN-02); the server checks
 * everything again. Above the cap, a loan type that allows it asks for the signed consent.
 */
export function RequestLoanDialog({
  slug,
  options,
  onBehalf,
}: {
  slug: string;
  options: RequestOptions;
  onBehalf?: boolean;
}) {
  const t = useTranslations("loans.request");
  const f = useFormatter();
  const ar = useLocale() === "ar";
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const errors = useFieldErrors(state);
  const fileId = useId();
  const reasonId = useId();
  const [typeId, setTypeId] = useState(options.types.length === 1 ? options.types[0]!.id : "");
  const [principal, setPrincipal] = useState("");
  const [count, setCount] = useState("1");
  const type = options.types.find((x) => x.id === typeId) ?? null;
  const p = Number(principal);
  const n = Number(count);
  const installment = p > 0 && n >= 1 ? Math.ceil((p / n) * 100) / 100 : null;
  const cap = options.loanCapWage !== null ? Math.round(Number(options.loanCapWage) * options.capPercent) / 100 : null;
  const overCap = installment !== null && cap !== null && installment > cap;
  const submit = (form: HTMLFormElement) =>
    start(async () => {
      const fd = new FormData(form);
      let consentFileId: string | undefined;
      const file = fd.get("consent");
      if (file instanceof File && file.size > 0) {
        if (!FILE_TYPES.includes(file.type) || file.size > FILE_MAX) {
          setState({
            ok: false,
            error: {
              code: "VALIDATION",
              messageKey: "errors.validation.invalid",
              fieldErrors: { consentFileId: ["loans.request.fileRule"] },
            },
          });
          return;
        }
        const upload = await requestConsentUploadAction(slug, {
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
        consentFileId = upload.data.fileId;
      }
      const result = await requestLoanAction(slug, {
        employeeId: onBehalf ? options.employeeId : undefined,
        loanTypeId: fd.get("loanTypeId"),
        principal: fd.get("principal"),
        installmentCount: fd.get("installmentCount"),
        firstPeriod: fd.get("firstPeriod"),
        reason: fd.get("reason") || undefined,
        consentFileId,
      });
      setState(result);
      if (result.ok) {
        toast.success(result.data.status === "approved" ? t("approved") : t("submitted"));
        setOpen(false);
        router.refresh();
      }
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
        <Button disabled={options.types.length === 0}>
          <PlusIcon aria-hidden />
          {t("button")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("hint")}</DialogDescription>
        </DialogHeader>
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
            name="loanTypeId"
            label={t("type")}
            required
            defaultValue={typeId}
            onChange={setTypeId}
            options={options.types.map((x) => ({ value: x.id, label: ar ? x.nameAr : x.nameEn }))}
            errors={errors("loanTypeId")}
          />
          {type ? (
            <p className="text-caption text-muted-foreground">
              {t("limits", {
                installments: type.maxInstallments,
                max: type.maxAmount ? f.number(Number(type.maxAmount)) : t("noMax"),
              })}
            </p>
          ) : null}
          <TextField
            name="principal"
            label={t("principal")}
            inputMode="decimal"
            dir="ltr"
            required
            value={principal}
            onChange={(e) => setPrincipal(e.target.value)}
            errors={errors("principal")}
          />
          <TextField
            name="installmentCount"
            label={t("installments")}
            inputMode="numeric"
            dir="ltr"
            required
            value={count}
            onChange={(e) => setCount(e.target.value)}
            errors={errors("installmentCount")}
          />
          <TextField
            name="firstPeriod"
            type="month"
            dir="ltr"
            required
            label={t("firstPeriod")}
            defaultValue={options.earliestPeriod}
            min={options.earliestPeriod}
            errors={errors("firstPeriod")}
          />
          {installment !== null ? (
            <p role="status" className={overCap ? "text-warning" : "text-muted-foreground"}>
              {t("installment", { amount: f.number(installment, { minimumFractionDigits: 2 }) })}{" "}
              {cap !== null
                ? t(overCap ? "overCap" : "underCap", { cap: f.number(cap, { minimumFractionDigits: 2 }) })
                : t("noSalary")}
            </p>
          ) : null}
          {overCap && type?.capPolicy === "allow_with_consent" ? (
            <Field id={fileId} label={t("consent")} hint={t("consentHint")} errors={errors("consentFileId")} required>
              {(control) => <Input type="file" name="consent" accept=".pdf,.jpg,.jpeg,.png" {...control} />}
            </Field>
          ) : null}
          {overCap && type?.capPolicy === "block" ? <p className="text-danger">{t("blocked")}</p> : null}
          <Field id={reasonId} label={t("reason")} errors={errors("reason")}>
            {(control) => <Textarea name="reason" rows={3} maxLength={500} {...control} />}
          </Field>
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
              {pending ? t("sending") : t("send")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function WithdrawLoanButton({ slug, loanId }: { slug: string; loanId: string }) {
  const t = useTranslations("loans.detail");
  return (
    <ConfirmAction
      action={() => withdrawLoanAction(slug, loanId)}
      trigger={t("withdraw")}
      title={t("withdrawTitle")}
      body={t("withdrawBody")}
      confirm={t("withdraw")}
      pending={t("withdrawing")}
      done={t("withdrawn")}
      destructive
    />
  );
}

export function DisburseDialog({ slug, loanId }: { slug: string; loanId: string }) {
  const t = useTranslations("loans.detail");
  return (
    <ActionDialog
      action={disburseLoanAction.bind(null, slug)}
      trigger={t("disburse")}
      triggerVariant="default"
      title={t("disburseTitle")}
      description={t("disburseHint")}
      submit={t("disburse")}
      pending={t("saving")}
      done={t("disbursed")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="loanId" value={loanId} />
          <TextField name="reference" label={t("reference")} maxLength={200} errors={errors("reference")} />
        </>
      )}
    </ActionDialog>
  );
}

export function LoanChangeDialog({ slug, loanId }: { slug: string; loanId: string }) {
  const t = useTranslations("loans.detail");
  const reasonId = useId();
  return (
    <ActionDialog
      action={requestLoanChangeAction.bind(null, slug)}
      trigger={t("change")}
      title={t("changeTitle")}
      description={t("changeHint")}
      submit={t("changeSend")}
      pending={t("saving")}
      done={t("changeSent")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="loanId" value={loanId} />
          <SelectField
            name="kind"
            label={t("changeKind")}
            required
            defaultValue="defer"
            options={(["defer", "settle"] as const).map((k) => ({ value: k, label: t(`changeKinds.${k}`) }))}
            errors={errors("kind")}
          />
          <Field id={reasonId} label={t("reason")} errors={errors("reason")} required>
            {(control) => <Textarea name="reason" rows={3} maxLength={500} required {...control} />}
          </Field>
          <TextField
            name="reference"
            label={t("reference")}
            hint={t("referenceHint")}
            maxLength={200}
            errors={errors("reference")}
          />
        </>
      )}
    </ActionDialog>
  );
}
