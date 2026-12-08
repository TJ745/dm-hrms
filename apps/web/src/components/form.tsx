"use client";

import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Button } from "@dmhr/ui/components/button";
import { Field } from "@dmhr/ui/components/field";
import { Input } from "@dmhr/ui/components/input";
import { CircleAlertIcon, Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import type * as React from "react";
import { useFormStatus } from "react-dom";

/** The client's view of an ActionResult (API_AND_SERVER_ACTIONS §2.3). */
export type FormState =
  | { ok: true; data?: unknown }
  | {
      ok: false;
      error: {
        code: string;
        messageKey: string;
        params?: Record<string, string | number>;
        fieldErrors?: Record<string, string[]>;
      };
    }
  | null;

/** Translates a list of i18n keys (field errors carry keys, never text). */
export function useFieldErrors(state: FormState) {
  const t = useTranslations();
  return (name: string): string[] | undefined => {
    if (!state || state.ok) return undefined;
    const keys = state.error.fieldErrors?.[name];
    return keys?.map((k) => t(k, state.error.params ?? {}));
  };
}

/**
 * The form-level message: shown for every error except plain field validation, which appears
 * under the fields (DESIGN_SYSTEM §7.3). role="alert" so it is announced.
 */
export function FormError({ state }: { state: FormState }) {
  const t = useTranslations();
  if (!state || state.ok) return null;
  const { code, messageKey, params, fieldErrors } = state.error;
  const onlyFields = code === "VALIDATION" && fieldErrors && !fieldErrors._form;
  if (onlyFields) return null;
  const text = fieldErrors?._form ? fieldErrors._form.map((k) => t(k)).join(" ") : t(messageKey, params ?? {});
  return (
    <Alert variant="destructive" role="alert">
      <CircleAlertIcon aria-hidden />
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );
}

/** Submit button with a pending state: spinner plus a verb (DESIGN_SYSTEM §6). */
export function SubmitButton({
  children,
  pendingLabel,
  ...props
}: React.ComponentProps<typeof Button> & { pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending || props.disabled} aria-disabled={pending} {...props}>
      {pending ? (
        <>
          <Loader2Icon className="animate-spin" aria-hidden />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </Button>
  );
}

/** A labelled text input wired to the field errors of a form state. */
export function TextField({
  name,
  label,
  hint,
  errors,
  className,
  ...input
}: Omit<React.ComponentProps<typeof Input>, "id" | "name"> & {
  name: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  errors?: string[];
}) {
  // Unique per page: several forms (or a dialog over a page) can share field names.
  const id = useId();
  return (
    <Field id={id} label={label} hint={hint} errors={errors} required={input.required} className={className}>
      {(control) => <Input name={name} {...input} {...control} />}
    </Field>
  );
}
