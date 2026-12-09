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
import { CircleAlertIcon, UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";
import { inviteMemberAction } from "./actions";
import type { ScopeChoice } from "./scope-choices";
import { ScopeSelect } from "./scope-select";

type RoleOption = { id: string; name: string; sensitiveOptIn: boolean };

/** Invite by email with one or more roles (MODULES D), all applying at one chosen scope. */
export function InviteDialog({ slug, roles, scopes }: { slug: string; roles: RoleOption[]; scopes: ScopeChoice[] }) {
  const t = useTranslations("members.invite");
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <UserPlusIcon aria-hidden />
          {t("open")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {open ? <InviteForm slug={slug} roles={roles} scopes={scopes} onDone={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function InviteForm({
  slug,
  roles,
  scopes,
  onDone,
}: {
  slug: string;
  roles: RoleOption[];
  scopes: ScopeChoice[];
  onDone: () => void;
}) {
  const t = useTranslations("members.invite");
  const [state, action] = useActionState<FormState, FormData>(inviteMemberAction.bind(null, slug), null);
  const errors = useFieldErrors(state);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (state?.ok) {
      toast.success(t("sent"));
      onDone();
    }
  }, [state, onDone, t]);
  const roleErrors = errors("roleId");
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormError state={state} />
      <TextField name="email" type="email" dir="ltr" required label={t("email")} errors={errors("email")} />
      <fieldset className="flex flex-col gap-2" aria-describedby={roleErrors ? "invite-roles-error" : undefined}>
        <legend className="mb-1 font-medium">{t("roles")}</legend>
        {roles.map((r) => (
          <div key={r.id} className="flex flex-col gap-1.5 rounded-md border px-3 py-2">
            <div className="flex items-center gap-2">
              <Checkbox
                id={`role-${r.id}`}
                name="roleId"
                value={r.id}
                checked={selected.has(r.id)}
                onCheckedChange={(c) =>
                  setSelected((s) => {
                    const n = new Set(s);
                    if (c === true) n.add(r.id);
                    else n.delete(r.id);
                    return n;
                  })
                }
              />
              <Label htmlFor={`role-${r.id}`}>{r.name}</Label>
            </div>
            {r.sensitiveOptIn && selected.has(r.id) ? (
              <div className="flex items-center gap-2 ps-6">
                <Checkbox id={`sens-${r.id}`} name={`sensitive:${r.id}`} />
                <Label htmlFor={`sens-${r.id}`} className="font-normal">
                  {t("includeSensitive")}
                </Label>
              </div>
            ) : null}
          </div>
        ))}
        {roleErrors ? (
          <p id="invite-roles-error" className="flex items-start gap-1.5 text-caption text-danger">
            <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {roleErrors.join(" ")}
          </p>
        ) : null}
      </fieldset>
      <ScopeSelect choices={scopes} />
      <SubmitButton pendingLabel={t("sending")}>{t("send")}</SubmitButton>
    </form>
  );
}
