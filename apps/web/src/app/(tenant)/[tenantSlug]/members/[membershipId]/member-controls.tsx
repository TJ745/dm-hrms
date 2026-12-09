"use client";

import { Checkbox } from "@dmhr/ui/components/checkbox";
import { Label } from "@dmhr/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@dmhr/ui/components/select";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError, type FormState, SubmitButton, useFieldErrors } from "@/components/form";
import type { ScopeChoice } from "../scope-choices";
import { ScopeSelect } from "../scope-select";

type Action = () => Promise<FormState>;

export function MemberActions({
  status,
  name,
  deactivate,
  reactivate,
  revokeSessions,
}: {
  status: "active" | "invited" | "deactivated";
  name: string;
  deactivate: Action;
  reactivate: Action;
  revokeSessions: Action;
}) {
  const t = useTranslations("members.manage");
  if (status === "deactivated") {
    return (
      <ConfirmAction
        action={reactivate}
        trigger={t("reactivate")}
        title={t("reactivateTitle", { name })}
        body={t("reactivateBody")}
        confirm={t("reactivate")}
        pending={t("reactivating")}
        done={t("reactivated")}
        size="default"
      />
    );
  }
  return (
    <>
      <ConfirmAction
        action={revokeSessions}
        trigger={t("revokeSessions")}
        title={t("revokeSessionsTitle", { name })}
        body={t("revokeSessionsBody")}
        confirm={t("revokeSessions")}
        pending={t("revoking")}
        done={t("sessionsRevoked")}
        size="default"
      />
      <ConfirmAction
        action={deactivate}
        trigger={t("deactivate")}
        title={t("deactivateTitle", { name })}
        body={t("deactivateBody")}
        confirm={t("deactivate")}
        pending={t("deactivating")}
        done={t("deactivated")}
        destructive
        variant="destructive"
        size="default"
      />
    </>
  );
}

export function RemoveRoleButton({ action, role, name }: { action: Action; role: string; name: string }) {
  const t = useTranslations("members.manage");
  return (
    <ConfirmAction
      action={action}
      trigger={t("removeRole")}
      title={t("removeRoleTitle", { role })}
      body={t("removeRoleBody", { role, name })}
      confirm={t("removeRole")}
      pending={t("removing")}
      done={t("roleRemoved")}
      destructive
      variant="ghost"
    />
  );
}

export function AssignRoleForm({
  action,
  roles,
  scopes,
}: {
  action: (prev: unknown, fd: FormData) => Promise<FormState>;
  roles: { id: string; name: string; sensitiveOptIn: boolean }[];
  scopes: ScopeChoice[];
}) {
  const t = useTranslations("members.manage");
  const [state, formAction] = useActionState<FormState, FormData>(action, null);
  const errors = useFieldErrors(state);
  const [roleId, setRoleId] = useState("");
  useEffect(() => {
    if (state?.ok) toast.success(t("roleAssigned"));
  }, [state, t]);
  if (roles.length === 0) return null;
  // A role the member can't hold twice (the owner role) leaves the list, which clears the choice.
  const chosen = roles.find((r) => r.id === roleId);
  const value = chosen ? roleId : "";
  const roleErrors = errors("roleId");
  return (
    <form action={formAction} className="flex flex-col gap-3 border-t pt-4" noValidate>
      <h3 className="font-semibold">{t("assignHeading")}</h3>
      <FormError state={state} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-60 flex-col gap-1.5">
          <Label htmlFor="assign-role">{t("role")}</Label>
          <Select name="roleId" value={value} onValueChange={setRoleId}>
            <SelectTrigger id="assign-role" className="w-full" aria-invalid={roleErrors ? true : undefined}>
              <SelectValue placeholder={t("chooseRole")} />
            </SelectTrigger>
            <SelectContent>
              {roles.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {roleErrors ? <p className="text-caption text-danger">{roleErrors.join(" ")}</p> : null}
        </div>
        <ScopeSelect choices={scopes} errors={errors("scope.type") ?? errors("scope")} />
        <SubmitButton pendingLabel={t("assigning")} disabled={!value}>
          {t("assign")}
        </SubmitButton>
      </div>
      {chosen?.sensitiveOptIn ? (
        <div className="flex items-center gap-2">
          <Checkbox id="assign-sensitive" name="includeSensitive" />
          <Label htmlFor="assign-sensitive" className="font-normal">
            {t("includeSensitive")}
          </Label>
        </div>
      ) : null}
    </form>
  );
}
