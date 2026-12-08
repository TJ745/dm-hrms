"use client";

import { Button } from "@dmhr/ui/components/button";
import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { addStaffAction, updateStaffAction } from "../actions";
import { ActionDialog, InputField, SelectField } from "../_components/forms";

const ROLES = ["super_admin", "support", "billing"] as const;

export function AddStaffDialog() {
  const t = useTranslations("platform.staff");
  const tRole = useTranslations("platform.nav.roles");
  return (
    <ActionDialog
      trigger={t("add")}
      triggerVariant="default"
      title={t("addTitle")}
      description={t("addBody")}
      action={addStaffAction}
      submit={t("addConfirm")}
      pending={t("adding")}
      done={t("added")}
    >
      <InputField name="email" type="email" label={t("email")} required dir="ltr" />
      <SelectField
        name="role"
        label={t("role")}
        defaultValue="support"
        options={ROLES.map((r) => ({ value: r, label: tRole(r) }))}
      />
    </ActionDialog>
  );
}

/** Role and on/off for one staff member. The last active super admin can't be removed. */
export function StaffRow({
  userId,
  role,
  active,
  self,
}: {
  userId: string;
  role: string;
  active: boolean;
  self: boolean;
}) {
  const t = useTranslations("platform.staff");
  const tRole = useTranslations("platform.nav.roles");
  const tErr = useTranslations();
  const [value, setValue] = useState(role);
  const [pending, start] = useTransition();
  const save = (nextRole: string, nextActive: boolean) =>
    start(async () => {
      const r = await updateStaffAction(userId, nextRole, nextActive);
      if (r.ok) toast.success(t("saved"));
      else {
        setValue(role);
        toast.error(tErr(r.error.messageKey, r.error.params ?? {}));
      }
    });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label={t("role")}
        value={value}
        disabled={pending || self}
        onChange={(e) => {
          setValue(e.target.value);
          save(e.target.value, active);
        }}
        className="h-8 rounded-md border bg-card px-2"
      >
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {tRole(r)}
          </option>
        ))}
      </select>
      {self ? null : (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => save(value, !active)}>
          {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
          {active ? t("deactivate") : t("activate")}
        </Button>
      )}
    </div>
  );
}
