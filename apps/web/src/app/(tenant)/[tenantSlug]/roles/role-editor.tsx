"use client";

import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Badge } from "@dmhr/ui/components/badge";
import { Checkbox } from "@dmhr/ui/components/checkbox";
import { Label } from "@dmhr/ui/components/label";
import { Textarea } from "@dmhr/ui/components/textarea";
import { Field } from "@dmhr/ui/components/field";
import { ShieldAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";

export type PermissionGroup = { module: string; codes: { code: string; sensitive: string | null }[] };

export const permissionKey = (code: string) => code.replaceAll(".", "_");

/**
 * The role editor (MODULES D): permissions grouped by module, sensitive ones marked with the
 * group they unlock (PERMISSIONS §3). Read-only for the owner role and for members without
 * role.manage.
 */
export function RoleEditor({
  action,
  groups,
  role,
  readOnly,
}: {
  action: (prev: unknown, fd: FormData) => Promise<FormState>;
  groups: PermissionGroup[];
  role: {
    id?: string;
    version?: number;
    nameAr: string;
    nameEn: string;
    description: string | null;
    permissions: string[];
  } | null;
  readOnly: boolean;
}) {
  const t = useTranslations("roles.editor");
  const tp = useTranslations("permissions");
  const [state, formAction] = useActionState<FormState, FormData>(action, null);
  const errors = useFieldErrors(state);
  const [checked, setChecked] = useState<Set<string>>(new Set(role?.permissions ?? []));
  useEffect(() => {
    if (state?.ok) toast.success(t("saved"));
  }, [state, t]);
  const sensitiveChosen = groups.flatMap((g) => g.codes).filter((c) => c.sensitive && checked.has(c.code));

  return (
    <form action={formAction} className="flex flex-col gap-6" noValidate>
      {role?.id ? <input type="hidden" name="roleId" value={role.id} /> : null}
      {role?.version ? <input type="hidden" name="expectedVersion" value={role.version} /> : null}
      <FormError state={state} />
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          name="nameAr"
          dir="rtl"
          lang="ar"
          required
          label={t("nameAr")}
          defaultValue={role?.nameAr}
          disabled={readOnly}
          errors={errors("nameAr")}
        />
        <TextField
          name="nameEn"
          dir="ltr"
          lang="en"
          required
          label={t("nameEn")}
          defaultValue={role?.nameEn}
          disabled={readOnly}
          errors={errors("nameEn")}
        />
        <Field id="f-description" label={t("description")} errors={errors("description")} className="md:col-span-2">
          {(control) => (
            <Textarea
              name="description"
              rows={2}
              defaultValue={role?.description ?? ""}
              disabled={readOnly}
              {...control}
            />
          )}
        </Field>
      </div>

      {sensitiveChosen.length > 0 ? (
        <Alert variant="warning" role="status">
          <ShieldAlertIcon aria-hidden />
          <AlertDescription>{t("sensitiveWarning", { count: sensitiveChosen.length })}</AlertDescription>
        </Alert>
      ) : null}

      {errors("permissions") ? <p className="text-danger">{errors("permissions")!.join(" ")}</p> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {groups.map((g) => (
          <fieldset key={g.module} className="flex flex-col gap-2 rounded-lg border bg-card p-4" disabled={readOnly}>
            <legend className="px-1 font-semibold">{tp(`modules.${g.module}`)}</legend>
            {g.codes.map(({ code, sensitive }) => {
              const id = `perm-${permissionKey(code)}`;
              return (
                <div key={code} className="flex items-start gap-2">
                  <Checkbox
                    id={id}
                    name="permission"
                    value={code}
                    checked={checked.has(code)}
                    disabled={readOnly}
                    className="mt-0.5"
                    onCheckedChange={(c) =>
                      setChecked((s) => {
                        const n = new Set(s);
                        if (c === true) n.add(code);
                        else n.delete(code);
                        return n;
                      })
                    }
                  />
                  <Label htmlFor={id} className="flex flex-wrap items-center gap-2 font-normal">
                    {tp(`codes.${permissionKey(code)}`)}
                    {sensitive ? <Badge variant="warning">{tp(`sensitive.${sensitive}`)}</Badge> : null}
                    <bdi className="font-mono text-caption text-muted-foreground">{code}</bdi>
                  </Label>
                </div>
              );
            })}
          </fieldset>
        ))}
      </div>

      {readOnly ? null : (
        <div className="sticky bottom-0 -mx-4 flex justify-end border-t bg-background/95 px-4 py-3 lg:-mx-7 lg:px-7">
          <SubmitButton pendingLabel={t("saving")}>{t("save")}</SubmitButton>
        </div>
      )}
    </form>
  );
}
