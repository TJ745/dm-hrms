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
import { Loader2Icon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type * as React from "react";
import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { FormError, type FormState, TextField, useFieldErrors } from "@/components/form";
import type { Errors, Option } from "../organization/org-ui";
import { SelectField } from "../organization/org-ui";

type FormAction = (prev: unknown, fd: FormData) => Promise<FormState>;

/**
 * A form that keeps what was typed when the server rejects it. React resets uncontrolled
 * fields after a form `action` completes; submitting through a transition instead leaves the
 * values in place, so a long form (hire, exit) never has to be retyped after an error.
 */
export function ActionForm({
  action,
  submit,
  pending,
  done,
  onDone,
  children,
  className,
  submitVariant,
}: {
  action: FormAction;
  submit: string;
  pending: string;
  done?: string;
  onDone?: () => void;
  children: (errors: Errors) => React.ReactNode;
  className?: string;
  submitVariant?: React.ComponentProps<typeof Button>["variant"];
}) {
  const [state, run] = useActionState<FormState, FormData>(action, null);
  const [isPending, start] = useTransition();
  const errors = useFieldErrors(state);
  const top = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!state) return;
    if (state.ok) {
      if (done) toast.success(done);
      onDone?.();
    } else {
      // Bring the first problem into view: the form-level alert or the first invalid field.
      const target = top.current?.querySelector<HTMLElement>('[role="alert"], [aria-invalid="true"]');
      target?.focus?.();
      target?.scrollIntoView?.({ block: "center" });
    }
  }, [state, done, onDone]);
  return (
    <form
      ref={top}
      noValidate
      className={className ?? "flex flex-col gap-4"}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        start(() => run(fd));
      }}
    >
      <FormError state={state} />
      {children(errors)}
      <div>
        <Button type="submit" variant={submitVariant} disabled={isPending} aria-disabled={isPending}>
          {isPending ? (
            <>
              <Loader2Icon className="animate-spin" aria-hidden />
              {pending}
            </>
          ) : (
            submit
          )}
        </Button>
      </div>
    </form>
  );
}

/** A dialog holding one ActionForm: closes and toasts on success; errors stay in the dialog. */
export function ActionDialog({
  action,
  trigger,
  title,
  description,
  submit,
  pending,
  done,
  children,
  triggerVariant = "outline",
  triggerSize = "sm",
  wide,
  destructive,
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
  destructive?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={triggerVariant} size={triggerSize}>
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent className={wide ? "max-h-[90vh] overflow-y-auto sm:max-w-2xl" : "sm:max-w-lg"}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {open ? (
          <ActionForm
            action={action}
            submit={submit}
            pending={pending}
            done={done}
            onDone={() => setOpen(false)}
            submitVariant={destructive ? "destructive" : "default"}
          >
            {children}
          </ActionForm>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** A business date (Riyadh calendar day), posted as YYYY-MM-DD. */
export function DateField({
  name,
  label,
  errors,
  defaultValue,
  required,
  hint,
  min,
  max,
}: {
  name: string;
  label: string;
  errors?: string[];
  defaultValue?: string | null;
  required?: boolean;
  hint?: string;
  min?: string;
  max?: string;
}) {
  return (
    <TextField
      type="date"
      dir="ltr"
      name={name}
      label={label}
      hint={hint}
      errors={errors}
      defaultValue={defaultValue ?? ""}
      required={required}
      min={min}
      max={max}
      className="sm:max-w-60"
    />
  );
}

/**
 * An expiry date entered on either calendar (D25): Gregorian, or Hijri (Umm al-Qura) as
 * YYYY-MM-DD. The server converts a Hijri date and keeps both.
 */
export function ExpiryFields({
  errors,
  defaults,
  required,
}: {
  errors: Errors;
  defaults?: { expiryDate: string | null; expiryHijri: string | null };
  required?: boolean;
}) {
  const t = useTranslations("employees.fields");
  const [calendar, setCalendar] = useState<"gregorian" | "hijri">(defaults?.expiryHijri ? "hijri" : "gregorian");
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 font-medium">{t("expiry")}</legend>
      <div className="flex gap-4" role="radiogroup" aria-label={t("expiryCalendar")}>
        {(["gregorian", "hijri"] as const).map((c) => (
          <label key={c} className="flex items-center gap-2">
            <input
              type="radio"
              name="__expiryCalendar"
              value={c}
              checked={calendar === c}
              onChange={() => setCalendar(c)}
              className="size-4 accent-primary"
            />
            {t(`calendars.${c}`)}
          </label>
        ))}
      </div>
      {calendar === "gregorian" ? (
        <DateField
          name="expiryDate"
          label={t("expiryDate")}
          required={required}
          defaultValue={defaults?.expiryDate}
          errors={errors("expiryDate")}
        />
      ) : (
        <TextField
          name="expiryHijri"
          dir="ltr"
          inputMode="numeric"
          label={t("expiryHijri")}
          hint={t("expiryHijriHint")}
          placeholder="1447-09-12"
          required={required}
          defaultValue={defaults?.expiryHijri ?? ""}
          errors={errors("expiryHijri")}
          className="sm:max-w-60"
        />
      )}
    </fieldset>
  );
}

// ISO 3166-1 alpha-2 codes; names come from the browser in the reader's language.
const COUNTRIES =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(
    " ",
  );

/** Nationality as a country, Saudi Arabia first; posted as the two-letter code. */
export function NationalityField({ errors, defaultValue }: { errors?: string[]; defaultValue?: string }) {
  const t = useTranslations("employees.fields");
  const locale = useLocale();
  const options = useMemo<Option[]>(() => {
    const names = new Intl.DisplayNames([locale], { type: "region" });
    const all = COUNTRIES.map((c) => ({ value: c, label: names.of(c) ?? c }));
    const rest = all.filter((o) => o.value !== "SA").sort((a, b) => a.label.localeCompare(b.label, locale));
    return [all.find((o) => o.value === "SA")!, ...rest];
  }, [locale]);
  return (
    <SelectField
      name="nationality"
      label={t("nationality")}
      required
      options={options}
      defaultValue={defaultValue ?? "SA"}
      errors={errors}
    />
  );
}
