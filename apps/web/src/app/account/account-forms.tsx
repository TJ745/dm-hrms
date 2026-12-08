"use client";

import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Checkbox } from "@dmhr/ui/components/checkbox";
import { Label } from "@dmhr/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@dmhr/ui/components/select";
import { ShieldCheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";
import {
  changePasswordAction,
  confirmTwoFactorAction,
  disableTwoFactorAction,
  startTwoFactorAction,
  updatePreferencesAction,
} from "./actions";

/** Shows a success toast once per successful submit. */
function useSavedToast(state: FormState, message: string) {
  useEffect(() => {
    if (state?.ok) toast.success(message);
  }, [state, message]);
}

export function PreferencesForm({
  value,
}: {
  value: { locale: "ar" | "en"; digitPreference: "latn" | "arab"; showHijri: boolean };
}) {
  const t = useTranslations("account.preferences");
  const [state, action] = useActionState<FormState, FormData>(updatePreferencesAction, null);
  useSavedToast(state, t("saved"));
  return (
    <form action={action} className="flex flex-col gap-4">
      <FormError state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pref-locale">{t("language")}</Label>
          <Select name="locale" defaultValue={value.locale}>
            <SelectTrigger id="pref-locale" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ar" lang="ar">
                العربية
              </SelectItem>
              <SelectItem value="en" lang="en">
                English
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pref-digits">{t("digits")}</Label>
          <Select name="digitPreference" defaultValue={value.digitPreference}>
            <SelectTrigger id="pref-digits" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="latn">{t("digitsLatn")}</SelectItem>
              <SelectItem value="arab">{t("digitsArab")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox id="pref-hijri" name="showHijri" defaultChecked={value.showHijri} />
        <Label htmlFor="pref-hijri" className="font-normal">
          {t("showHijri")}
        </Label>
      </div>
      <div>
        <SubmitButton pendingLabel={t("saving")}>{t("save")}</SubmitButton>
      </div>
    </form>
  );
}

export function PasswordForm() {
  const t = useTranslations("account.password");
  const [state, action] = useActionState<FormState, FormData>(changePasswordAction, null);
  const errors = useFieldErrors(state);
  const ref = useRef<HTMLFormElement>(null);
  useSavedToast(state, t("changed"));
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="flex max-w-md flex-col gap-4" noValidate>
      <FormError state={state} />
      <TextField
        name="currentPassword"
        type="password"
        autoComplete="current-password"
        dir="ltr"
        required
        label={t("current")}
        errors={errors("currentPassword")}
      />
      <TextField
        name="password"
        type="password"
        autoComplete="new-password"
        dir="ltr"
        required
        label={t("new")}
        hint={t("hint")}
        errors={errors("password")}
      />
      <TextField
        name="confirmPassword"
        type="password"
        autoComplete="new-password"
        dir="ltr"
        required
        label={t("confirm")}
        errors={errors("confirmPassword")}
      />
      <div>
        <SubmitButton pendingLabel={t("saving")}>{t("save")}</SubmitButton>
      </div>
    </form>
  );
}

/**
 * Two-factor (ARCHITECTURE §7.1): confirm the password, scan the QR code, enter the first code.
 * Backup codes are shown once. Email codes work as a second method once two-factor is on (D32).
 */
export function TwoFactorSection({ enabled }: { enabled: boolean }) {
  const t = useTranslations("account.twoFactor");
  const [started, start] = useActionState<FormState, FormData>(startTwoFactorAction, null);
  const [confirmed, confirm] = useActionState<FormState, FormData>(confirmTwoFactorAction, null);
  const [disabled, disable] = useActionState<FormState, FormData>(disableTwoFactorAction, null);
  const startErrors = useFieldErrors(started);
  const confirmErrors = useFieldErrors(confirmed);
  const disableErrors = useFieldErrors(disabled);
  useSavedToast(confirmed, t("enabled"));
  useSavedToast(disabled, t("disabled"));

  if (enabled) {
    return (
      <form action={disable} className="flex max-w-md flex-col gap-4" noValidate>
        <FormError state={disabled} />
        <TextField
          name="password"
          type="password"
          autoComplete="current-password"
          dir="ltr"
          required
          label={t("passwordToDisable")}
          errors={disableErrors("password")}
        />
        <div>
          <SubmitButton variant="destructive" pendingLabel={t("disabling")}>
            {t("disable")}
          </SubmitButton>
        </div>
      </form>
    );
  }

  const setup = started?.ok ? (started.data as { qrSvg: string; secret: string; backupCodes: string[] }) : null;
  if (!setup) {
    return (
      <form action={start} className="flex max-w-md flex-col gap-4" noValidate>
        <FormError state={started} />
        <TextField
          name="password"
          type="password"
          autoComplete="current-password"
          dir="ltr"
          required
          label={t("passwordToEnable")}
          errors={startErrors("password")}
        />
        <div>
          <SubmitButton pendingLabel={t("starting")}>{t("enable")}</SubmitButton>
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <ol className="flex list-decimal flex-col gap-4 ps-5">
        <li className="flex flex-col gap-3">
          <span>{t("scan")}</span>
          {/* Our own SVG, drawn on the server from the otpauth URI. */}
          <div
            className="size-48 rounded-md border bg-white p-2"
            role="img"
            aria-label={t("qrLabel")}
            dangerouslySetInnerHTML={{ __html: setup.qrSvg }}
          />
          <span className="text-muted-foreground">
            {t("manual")} <bdi className="font-mono break-all text-foreground select-all">{setup.secret}</bdi>
          </span>
        </li>
        <li className="flex flex-col gap-3">
          <span>{t("saveBackup")}</span>
          <ul className="grid max-w-sm grid-cols-2 gap-1 rounded-md border bg-muted p-3 font-mono" dir="ltr">
            {setup.backupCodes.map((c) => (
              <li key={c} className="select-all">
                {c}
              </li>
            ))}
          </ul>
        </li>
        <li>
          <form action={confirm} className="flex max-w-xs flex-col gap-3" noValidate>
            <FormError state={confirmed} />
            <TextField
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              dir="ltr"
              required
              label={t("code")}
              errors={confirmErrors("code")}
            />
            <div>
              <SubmitButton pendingLabel={t("confirming")}>{t("confirm")}</SubmitButton>
            </div>
          </form>
        </li>
      </ol>
      {confirmed?.ok ? (
        <Alert variant="success" role="status">
          <ShieldCheckIcon aria-hidden />
          <AlertDescription>{t("enabled")}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

export function RevokeSession({ action }: { action: () => Promise<FormState> }) {
  const t = useTranslations("account.sessions");
  return (
    <ConfirmAction
      action={action}
      trigger={t("revoke")}
      title={t("revokeTitle")}
      body={t("revokeBody")}
      confirm={t("revoke")}
      pending={t("revoking")}
      done={t("revoked")}
      variant="ghost"
      destructive
    />
  );
}

export function RevokeOthers({ action }: { action: () => Promise<FormState> }) {
  const t = useTranslations("account.sessions");
  return (
    <div>
      <ConfirmAction
        action={action}
        trigger={t("revokeOthers")}
        title={t("revokeOthersTitle")}
        body={t("revokeOthersBody")}
        confirm={t("revokeOthers")}
        pending={t("revoking")}
        done={t("othersRevoked")}
        destructive
        size="default"
      />
    </div>
  );
}
