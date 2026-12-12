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
import { MARITAL_STATUSES } from "@dmhr/validation";
import { Loader2Icon, PlusIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError, type FormState, TextField, useFieldErrors } from "@/components/form";
import { ActionDialog } from "../employees/form-kit";
import { type Address, AddressFields, SelectField } from "../organization/org-ui";
import { requestContactChangeAction, requestProfileChangeAction, withdrawProfileChangeAction } from "./actions";

/**
 * Profile change requests (D65): the employee proposes new contact details, emergency contacts
 * or dependants; HR approves and the change is applied then. Names, identity numbers,
 * nationality and bank accounts stay with HR.
 */

function NoteField({ errors }: { errors?: string[] }) {
  const t = useTranslations("me.changes");
  const id = useId();
  return (
    <Field id={id} label={t("note")} hint={t("noteHint")} errors={errors}>
      {(control) => <Textarea name="note" rows={2} maxLength={1000} {...control} />}
    </Field>
  );
}

export function ContactChangeDialog({
  slug,
  defaults,
}: {
  slug: string;
  defaults: { mobile: string | null; personalEmail: string | null; maritalStatus: string | null; address: Address };
}) {
  const t = useTranslations("me.changes");
  const tf = useTranslations("employees.fields");
  const tm = useTranslations("employees.maritalStatuses");
  return (
    <ActionDialog
      action={requestContactChangeAction.bind(null, slug)}
      trigger={t("contact")}
      title={t("contactTitle")}
      description={t("hint")}
      submit={t("send")}
      pending={t("sending")}
      done={t("sent")}
      wide
    >
      {(errors) => (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="mobile"
              type="tel"
              dir="ltr"
              label={tf("mobile")}
              hint={tf("mobileHint")}
              defaultValue={defaults.mobile ?? ""}
              errors={errors("mobile")}
            />
            <TextField
              name="personalEmail"
              type="email"
              dir="ltr"
              label={tf("personalEmail")}
              defaultValue={defaults.personalEmail ?? ""}
              errors={errors("personalEmail")}
            />
            <SelectField
              name="maritalStatus"
              label={tf("maritalStatus")}
              noneLabel="—"
              defaultValue={defaults.maritalStatus ?? ""}
              options={MARITAL_STATUSES.map((s) => ({ value: s, label: tm(s) }))}
              errors={errors("maritalStatus")}
            />
          </div>
          <AddressFields errors={errors} defaults={defaults.address} />
          <NoteField errors={errors("note")} />
        </>
      )}
    </ActionDialog>
  );
}

/** A dialog that edits a whole list and sends it as one request. */
function ListChangeDialog<T>({
  trigger,
  title,
  initial,
  blank,
  max,
  section,
  listKey,
  slug,
  row,
}: {
  trigger: string;
  title: string;
  initial: T[];
  blank: () => T;
  max: number;
  section: "emergency_contacts" | "dependants";
  listKey: "contacts" | "dependants";
  slug: string;
  row: (
    item: T,
    i: number,
    set: (patch: Partial<T>) => void,
    errors: (name: string) => string[] | undefined,
  ) => React.ReactNode;
}) {
  const t = useTranslations("me.changes");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<T[]>(initial);
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const errors = useFieldErrors(state);
  const submit = (form: HTMLFormElement) =>
    start(async () => {
      const note = new FormData(form).get("note");
      const result = await requestProfileChangeAction(slug, { section, [listKey]: items, note: note || undefined });
      setState(result);
      if (result.ok) {
        toast.success(t("sent"));
        setOpen(false);
        router.refresh();
      }
    });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setItems(initial);
        else setState(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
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
          {items.length === 0 ? <p className="text-muted-foreground">{t("emptyList")}</p> : null}
          {items.map((item, i) => (
            <div key={i} className="flex flex-col gap-3 rounded-md border p-3">
              {row(
                item,
                i,
                (patch) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x))),
                (name) => errors(`${listKey}.${i}.${name}`),
              )}
              <div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}
                >
                  <Trash2Icon aria-hidden />
                  {t("remove", { n: i + 1 })}
                </Button>
              </div>
            </div>
          ))}
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={items.length >= max}
              onClick={() => setItems((xs) => [...xs, blank()])}
            >
              <PlusIcon aria-hidden />
              {t("add")}
            </Button>
          </div>
          <NoteField errors={errors("note")} />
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

function Text({
  label,
  value,
  onChange,
  errors,
  dir,
  type,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  errors?: string[];
  dir?: "ltr" | "rtl";
  type?: string;
}) {
  const id = useId();
  return (
    <Field id={id} label={label} errors={errors} required={type !== "date"}>
      {(control) => (
        <Input type={type} dir={dir} value={value} onChange={(e) => onChange(e.target.value)} {...control} />
      )}
    </Field>
  );
}

export type ContactItem = { name: string; relationship: string; phone: string; isPrimary: boolean };

export function EmergencyContactsChangeDialog({ slug, contacts }: { slug: string; contacts: ContactItem[] }) {
  const t = useTranslations("me.changes");
  const tf = useTranslations("employees.family");
  return (
    <ListChangeDialog<ContactItem>
      slug={slug}
      trigger={t("contacts")}
      title={t("contactsTitle")}
      initial={contacts}
      blank={() => ({ name: "", relationship: "", phone: "", isPrimary: contacts.length === 0 })}
      max={5}
      section="emergency_contacts"
      listKey="contacts"
      row={(c, _i, set, errors) => (
        <div className="grid gap-3 sm:grid-cols-3">
          <Text label={tf("name")} value={c.name} onChange={(v) => set({ name: v })} errors={errors("name")} />
          <Text
            label={tf("relationship")}
            value={c.relationship}
            onChange={(v) => set({ relationship: v })}
            errors={errors("relationship")}
          />
          <Text
            label={tf("phone")}
            type="tel"
            dir="ltr"
            value={c.phone}
            onChange={(v) => set({ phone: v })}
            errors={errors("phone")}
          />
          <label className="flex items-center gap-2 sm:col-span-3">
            <input type="checkbox" checked={c.isPrimary} onChange={(e) => set({ isPrimary: e.target.checked })} />
            {tf("primary")}
          </label>
        </div>
      )}
    />
  );
}

export type DependantItem = {
  id: string | null;
  nameAr: string;
  nameEn: string;
  relationship: string;
  birthDate: string;
};

export function DependantsChangeDialog({ slug, dependants }: { slug: string; dependants: DependantItem[] }) {
  const t = useTranslations("me.changes");
  const tf = useTranslations("employees.family");
  return (
    <ListChangeDialog<DependantItem>
      slug={slug}
      trigger={t("dependants")}
      title={t("dependantsTitle")}
      initial={dependants}
      blank={() => ({ id: null, nameAr: "", nameEn: "", relationship: "", birthDate: "" })}
      max={15}
      section="dependants"
      listKey="dependants"
      row={(d, _i, set, errors) => (
        <div className="grid gap-3 sm:grid-cols-2">
          <Text
            label={tf("nameAr")}
            dir="rtl"
            value={d.nameAr}
            onChange={(v) => set({ nameAr: v })}
            errors={errors("nameAr")}
          />
          <Text
            label={tf("nameEn")}
            dir="ltr"
            value={d.nameEn}
            onChange={(v) => set({ nameEn: v })}
            errors={errors("nameEn")}
          />
          <Text
            label={tf("relationship")}
            value={d.relationship}
            onChange={(v) => set({ relationship: v })}
            errors={errors("relationship")}
          />
          <Text
            label={tf("birthDate")}
            type="date"
            dir="ltr"
            value={d.birthDate}
            onChange={(v) => set({ birthDate: v })}
            errors={errors("birthDate")}
          />
        </div>
      )}
    />
  );
}

export function WithdrawProfileChangeButton({ slug, eventId }: { slug: string; eventId: string }) {
  const t = useTranslations("me.changes");
  return (
    <ConfirmAction
      action={() => withdrawProfileChangeAction(slug, eventId)}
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
