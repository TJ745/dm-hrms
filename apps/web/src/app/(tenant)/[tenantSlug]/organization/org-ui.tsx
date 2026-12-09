"use client";

import { Button } from "@dmhr/ui/components/button";
import { Checkbox } from "@dmhr/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@dmhr/ui/components/dialog";
import { Label } from "@dmhr/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@dmhr/ui/components/select";
import { CircleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type * as React from "react";
import { useActionState, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";
import { type ActiveKind, setActiveAction } from "./actions";

export type Errors = (name: string) => string[] | undefined;
type FormAction = (prev: unknown, fd: FormData) => Promise<FormState>;

/**
 * A dialog holding one form (DESIGN_SYSTEM §6): closes and toasts on success; errors stay in
 * the dialog. The form is mounted only while open, so it starts clean each time.
 */
export function FormDialog({
  action,
  trigger,
  title,
  description,
  submit,
  pending,
  done,
  children,
  triggerVariant = "default",
  triggerSize = "default",
  wide,
}: {
  action: FormAction;
  trigger: React.ReactNode;
  title: string;
  description?: string;
  submit: string;
  pending: string;
  done: string;
  children: (errors: Errors) => React.ReactNode;
  triggerVariant?: React.ComponentProps<typeof Button>["variant"];
  triggerSize?: React.ComponentProps<typeof Button>["size"];
  wide?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={triggerVariant} size={triggerSize}>
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent className={wide ? "sm:max-w-2xl" : "sm:max-w-lg"}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {open ? (
          <DialogForm action={action} submit={submit} pending={pending} done={done} onDone={() => setOpen(false)}>
            {children}
          </DialogForm>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DialogForm({
  action,
  submit,
  pending,
  done,
  onDone,
  children,
}: {
  action: FormAction;
  submit: string;
  pending: string;
  done: string;
  onDone: () => void;
  children: (errors: Errors) => React.ReactNode;
}) {
  const [state, formAction] = useActionState<FormState, FormData>(action, null);
  const errors = useFieldErrors(state);
  useEffect(() => {
    if (state?.ok) {
      toast.success(done);
      onDone();
    }
  }, [state, done, onDone]);
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <FormError state={state} />
      {children(errors)}
      <SubmitButton pendingLabel={pending}>{submit}</SubmitButton>
    </form>
  );
}

/** A page-level form (not in a dialog) with the same error handling. */
export function InlineForm({
  action,
  submit,
  pending,
  done,
  children,
  className,
}: {
  action: FormAction;
  submit: string;
  pending: string;
  done?: string;
  children: (errors: Errors) => React.ReactNode;
  className?: string;
}) {
  const [state, formAction] = useActionState<FormState, FormData>(action, null);
  const errors = useFieldErrors(state);
  useEffect(() => {
    if (state?.ok && done) toast.success(done);
  }, [state, done]);
  return (
    <form action={formAction} className={className ?? "flex flex-col gap-4"} noValidate>
      <FormError state={state} />
      {children(errors)}
      <div>
        <SubmitButton pendingLabel={pending}>{submit}</SubmitButton>
      </div>
    </form>
  );
}

/** Deactivate or reactivate a record, with confirmation. Records are never deleted (MODULES B). */
export function ActiveToggle({
  slug,
  kind,
  id,
  active,
  name,
}: {
  slug: string;
  kind: ActiveKind;
  id: string;
  active: boolean;
  name: string;
}) {
  const t = useTranslations("organization.active");
  return (
    <ConfirmAction
      action={() => setActiveAction(slug, kind, id, !active)}
      trigger={active ? t("deactivate") : t("reactivate")}
      title={active ? t("deactivateTitle", { name }) : t("reactivateTitle", { name })}
      body={active ? t("deactivateBody") : t("reactivateBody")}
      confirm={active ? t("deactivate") : t("reactivate")}
      pending={active ? t("deactivating") : t("reactivating")}
      done={active ? t("deactivated") : t("reactivated")}
      destructive={active}
      variant="ghost"
    />
  );
}

/** Arabic and English names: both required (DESIGN_SYSTEM §3: every record has both). */
export function NameFields({ errors, defaults }: { errors: Errors; defaults?: { nameAr?: string; nameEn?: string } }) {
  const t = useTranslations("organization.fields");
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField
        name="nameAr"
        dir="rtl"
        lang="ar"
        required
        label={t("nameAr")}
        defaultValue={defaults?.nameAr}
        errors={errors("nameAr")}
      />
      <TextField
        name="nameEn"
        dir="ltr"
        lang="en"
        required
        label={t("nameEn")}
        defaultValue={defaults?.nameEn}
        errors={errors("nameEn")}
      />
    </div>
  );
}

export function CodeField({ errors, defaultValue }: { errors: Errors; defaultValue?: string }) {
  const t = useTranslations("organization.fields");
  return (
    <TextField
      name="code"
      dir="ltr"
      required
      label={t("code")}
      hint={t("codeHint")}
      defaultValue={defaultValue}
      errors={errors("code")}
      className="sm:max-w-60"
      autoCapitalize="characters"
    />
  );
}

export type Address = {
  street: string | null;
  building: string | null;
  district: string | null;
  city: string | null;
  postalCode: string | null;
};

export function AddressFields({ errors, defaults }: { errors: Errors; defaults?: Address }) {
  const t = useTranslations("organization.fields");
  return (
    <fieldset className="grid gap-4 sm:grid-cols-2">
      <legend className="mb-2 font-medium">{t("address")}</legend>
      <TextField
        name="address.street"
        label={t("street")}
        defaultValue={defaults?.street ?? ""}
        errors={errors("address.street")}
      />
      <TextField
        name="address.building"
        dir="ltr"
        inputMode="numeric"
        label={t("building")}
        defaultValue={defaults?.building ?? ""}
        errors={errors("address.building")}
      />
      <TextField
        name="address.district"
        label={t("district")}
        defaultValue={defaults?.district ?? ""}
        errors={errors("address.district")}
      />
      <TextField
        name="address.city"
        label={t("city")}
        defaultValue={defaults?.city ?? ""}
        errors={errors("address.city")}
      />
      <TextField
        name="address.postalCode"
        dir="ltr"
        inputMode="numeric"
        label={t("postalCode")}
        defaultValue={defaults?.postalCode ?? ""}
        errors={errors("address.postalCode")}
      />
    </fieldset>
  );
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/** Working days as checkboxes, 0 = Sunday … 6 = Saturday (posted as repeated `name` values). */
export function WorkWeekField({
  name,
  label,
  defaults,
  errors,
  disabled,
}: {
  name: string;
  label: string;
  defaults: readonly number[];
  errors?: string[];
  disabled?: boolean;
}) {
  const t = useTranslations("organization.weekdays");
  const id = useId();
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={errors ? `${id}-error` : undefined} disabled={disabled}>
      <legend className="mb-1 font-medium">{label}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {WEEKDAYS.map((d) => (
          <div key={d} className="flex items-center gap-2">
            <Checkbox
              id={`${id}-${d}`}
              name={name}
              value={String(d)}
              defaultChecked={defaults.includes(d)}
              disabled={disabled}
            />
            <Label htmlFor={`${id}-${d}`} className="font-normal">
              {t(String(d))}
            </Label>
          </div>
        ))}
      </div>
      {errors ? (
        <p id={`${id}-error`} className="flex items-start gap-1.5 text-caption text-danger">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {errors.join(" ")}
        </p>
      ) : null}
    </fieldset>
  );
}

export type Option = { value: string; label: string };

/**
 * A select posted under `name` through a hidden input, so "none" can post an empty value
 * (Radix items can't have an empty value).
 */
export function SelectField({
  name,
  label,
  options,
  defaultValue = "",
  noneLabel,
  errors,
  hint,
  required,
  onChange,
}: {
  name: string;
  label: string;
  options: Option[];
  defaultValue?: string;
  /** Offer an empty choice with this label. */
  noneLabel?: string;
  errors?: string[];
  hint?: string;
  required?: boolean;
  onChange?: (value: string) => void;
}) {
  const id = useId();
  const NONE = "__none";
  const [value, setValue] = useState(defaultValue || (noneLabel ? NONE : ""));
  const errorId = errors ? `${id}-error` : undefined;
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? (
          <span aria-hidden className="text-destructive">
            *
          </span>
        ) : null}
      </Label>
      <input type="hidden" name={name} value={value === NONE ? "" : value} />
      <Select
        value={value}
        onValueChange={(v) => {
          setValue(v);
          onChange?.(v === NONE ? "" : v);
        }}
      >
        <SelectTrigger
          id={id}
          className="w-full"
          aria-invalid={errors ? true : undefined}
          aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
        >
          <SelectValue placeholder={noneLabel} />
        </SelectTrigger>
        <SelectContent>
          {noneLabel ? <SelectItem value={NONE}>{noneLabel}</SelectItem> : null}
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hint ? (
        <p id={hintId} className="text-caption text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {errors ? (
        <p id={errorId} className="flex items-start gap-1.5 text-caption text-danger">
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {errors.join(" ")}
        </p>
      ) : null}
    </div>
  );
}

/** Every IANA time zone the runtime knows, Riyadh first (D3). */
export function timeZoneOptions(): Option[] {
  const zones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["Asia/Riyadh"];
  return ["Asia/Riyadh", ...zones.filter((z) => z !== "Asia/Riyadh")].map((z) => ({ value: z, label: z }));
}

/** A checkbox posted as "on" when checked. */
export function CheckboxField({
  name,
  label,
  defaultChecked,
  hint,
}: {
  name: string;
  label: string;
  defaultChecked?: boolean;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Checkbox
          id={id}
          name={name}
          defaultChecked={defaultChecked}
          aria-describedby={hint ? `${id}-hint` : undefined}
        />
        <Label htmlFor={id} className="font-normal">
          {label}
        </Label>
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="ps-6 text-caption text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
