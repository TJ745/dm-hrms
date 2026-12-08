"use client";

import { Button } from "@dmhr/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@dmhr/ui/components/dialog";
import { Field } from "@dmhr/ui/components/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@dmhr/ui/components/select";
import { Textarea } from "@dmhr/ui/components/textarea";
import { useTranslations } from "next-intl";
import type * as React from "react";
import { createContext, useActionState, useContext, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";

type FormAction = (prev: unknown, fd: FormData) => Promise<FormState>;

/** The field errors of the enclosing console form, so fields don't need them passed down. */
const ErrorsContext = createContext<(name: string) => string[] | undefined>(() => undefined);
export const useConsoleErrors = () => useContext(ErrorsContext);

function ConsoleForm({
  action,
  hidden,
  children,
  submit,
  pending,
  done,
  destructive,
  onDone,
  footer: Footer = "div",
}: {
  action: FormAction;
  hidden?: Record<string, string>;
  children: React.ReactNode;
  submit: string;
  pending: string;
  done: string;
  destructive?: boolean;
  onDone?: () => void;
  footer?: React.ElementType;
}) {
  const [state, formAction] = useActionState<FormState, FormData>(action, null);
  const errors = useFieldErrors(state);
  useEffect(() => {
    if (state?.ok) {
      toast.success(done);
      onDone?.();
    }
  }, [state, done, onDone]);
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      {Object.entries(hidden ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <FormError state={state} />
      <ErrorsContext.Provider value={errors}>{children}</ErrorsContext.Provider>
      <Footer>
        <SubmitButton variant={destructive ? "destructive" : "default"} pendingLabel={pending}>
          {submit}
        </SubmitButton>
      </Footer>
    </form>
  );
}

/** An inline form on a console page (settings, plan drafts). */
export function ActionForm(props: Omit<React.ComponentProps<typeof ConsoleForm>, "footer" | "onDone">) {
  return <ConsoleForm {...props} />;
}

/** A console action behind a dialog: most of them need a reason for the audit log. */
export function ActionDialog({
  trigger,
  title,
  description,
  triggerVariant = "outline",
  ...form
}: Omit<React.ComponentProps<typeof ConsoleForm>, "footer" | "onDone"> & {
  trigger: string;
  title: string;
  description?: string;
  triggerVariant?: React.ComponentProps<typeof Button>["variant"];
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={triggerVariant} size="sm">
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {open ? <ConsoleForm {...form} footer={DialogFooter} onDone={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** The reason every lifecycle change and override records (MODULES A). */
export function ReasonField() {
  const t = useTranslations("platform.common");
  return <TextAreaField name="reason" label={t("reason")} hint={t("reasonHint")} required />;
}

export function TextAreaField({
  name,
  label,
  hint,
  required,
  defaultValue,
  maxLength = 500,
}: {
  name: string;
  label: string;
  hint?: string;
  required?: boolean;
  defaultValue?: string;
  maxLength?: number;
}) {
  const id = useId();
  const errors = useConsoleErrors();
  return (
    <Field id={id} label={label} hint={hint} errors={errors(name)} required={required}>
      {(control) => <Textarea name={name} rows={3} maxLength={maxLength} defaultValue={defaultValue} {...control} />}
    </Field>
  );
}

export function SelectField({
  name,
  label,
  options,
  defaultValue,
  required,
}: {
  name: string;
  label: string;
  options: { value: string; label: string }[];
  defaultValue?: string;
  required?: boolean;
}) {
  const id = useId();
  const errors = useConsoleErrors();
  return (
    <Field id={id} label={label} errors={errors(name)} required={required}>
      {(control) => (
        <Select name={name} defaultValue={defaultValue ?? options[0]?.value}>
          <SelectTrigger {...control} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}

/** A text input with its errors from the enclosing console form. */
export function InputField(props: Omit<React.ComponentProps<typeof TextField>, "errors">) {
  const errors = useConsoleErrors();
  return <TextField {...props} errors={errors(props.name)} />;
}
