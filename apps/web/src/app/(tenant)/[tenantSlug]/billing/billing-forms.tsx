"use client";

import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError, type FormState, SubmitButton, TextField, useFieldErrors } from "@/components/form";
import {
  changePlanAction,
  payNowAction,
  saveProfileAction,
  setCancelAction,
  subscribeAction,
  updateCardAction,
} from "./actions";

type Profile = {
  legalName: string;
  vatNumber: string | null;
  crNumber: string | null;
  street: string;
  building: string;
  district: string;
  city: string;
  postalCode: string;
  billingEmail: string;
};

/** The buyer details printed on every invoice (ZATCA needs a VAT or CR number and the national address). */
export function ProfileForm({
  slug,
  profile,
  disabled,
}: {
  slug: string;
  profile: Profile | null;
  disabled?: boolean;
}) {
  const t = useTranslations("billing.profile");
  const [state, action] = useActionState<FormState, FormData>(saveProfileAction.bind(null, slug), null);
  const errors = useFieldErrors(state);
  useEffect(() => {
    if (state?.ok) toast.success(t("saved"));
  }, [state, t]);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormError state={state} />
      <fieldset disabled={disabled} className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="legalName"
          label={t("legalName")}
          required
          defaultValue={profile?.legalName}
          errors={errors("legalName")}
          className="sm:col-span-2"
        />
        <TextField
          name="vatNumber"
          label={t("vatNumber")}
          hint={t("vatHint")}
          dir="ltr"
          inputMode="numeric"
          defaultValue={profile?.vatNumber ?? ""}
          errors={errors("vatNumber")}
        />
        <TextField
          name="crNumber"
          label={t("crNumber")}
          hint={t("crHint")}
          dir="ltr"
          inputMode="numeric"
          defaultValue={profile?.crNumber ?? ""}
          errors={errors("crNumber")}
        />
        <TextField
          name="street"
          label={t("street")}
          required
          defaultValue={profile?.street}
          errors={errors("street")}
        />
        <TextField
          name="building"
          label={t("building")}
          hint={t("buildingHint")}
          required
          dir="ltr"
          inputMode="numeric"
          defaultValue={profile?.building}
          errors={errors("building")}
        />
        <TextField
          name="district"
          label={t("district")}
          required
          defaultValue={profile?.district}
          errors={errors("district")}
        />
        <TextField name="city" label={t("city")} required defaultValue={profile?.city} errors={errors("city")} />
        <TextField
          name="postalCode"
          label={t("postalCode")}
          required
          dir="ltr"
          inputMode="numeric"
          defaultValue={profile?.postalCode}
          errors={errors("postalCode")}
        />
        <TextField
          name="billingEmail"
          type="email"
          label={t("billingEmail")}
          hint={t("billingEmailHint")}
          required
          dir="ltr"
          defaultValue={profile?.billingEmail}
          errors={errors("billingEmail")}
        />
      </fieldset>
      {disabled ? null : (
        <div>
          <SubmitButton pendingLabel={t("saving")}>{t("save")}</SubmitButton>
        </div>
      )}
    </form>
  );
}

/** Runs an action that returns a hosted page, then goes there. Errors stay on the page. */
function useRedirectAction() {
  const t = useTranslations();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<FormState>) =>
    start(async () => {
      const result = await fn();
      if (result?.ok) {
        const url = (result.data as { redirectUrl?: string } | undefined)?.redirectUrl;
        if (url) window.location.assign(url);
      } else if (result) {
        toast.error(t(result.error.messageKey, result.error.params ?? {}));
      }
    });
  return { pending, run };
}

export type PlanCard = {
  planVersionId: string;
  name: string;
  monthly: string;
  annual: string;
  features: string[];
  limits: string[];
};

/**
 * Plan choice. During the trial (or after it ends) choosing a plan opens the hosted checkout;
 * with a subscription it changes the plan now, with a prorated credit and charge.
 */
export function PlanChooser({
  slug,
  plans,
  currentVersionId,
  currentInterval,
  subscribed,
  canChange,
}: {
  slug: string;
  plans: PlanCard[];
  currentVersionId: string;
  currentInterval: "monthly" | "annual" | null;
  subscribed: boolean;
  canChange: boolean;
}) {
  const t = useTranslations("billing.plans");
  const [interval, setInterval] = useState<"monthly" | "annual">(currentInterval ?? "monthly");
  const { pending, run } = useRedirectAction();
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-wrap items-center gap-2">
        <legend className="sr-only">{t("interval")}</legend>
        {(["monthly", "annual"] as const).map((i) => (
          <Button
            key={i}
            type="button"
            size="sm"
            variant={interval === i ? "default" : "outline"}
            aria-pressed={interval === i}
            onClick={() => setInterval(i)}
          >
            {t(i)}
          </Button>
        ))}
      </fieldset>
      <div className="grid gap-4 md:grid-cols-3">
        {plans.map((p) => {
          const current = subscribed && p.planVersionId === currentVersionId && interval === currentInterval;
          return (
            <Card key={p.planVersionId} size="sm">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  {p.name}
                  {current ? <Badge variant="success">{t("current")}</Badge> : null}
                </CardTitle>
                <CardDescription>
                  <span className="text-h3 font-semibold text-foreground tabular">
                    {interval === "monthly" ? p.monthly : p.annual}
                  </span>{" "}
                  {interval === "monthly" ? t("perEmployeeMonth") : t("perEmployeeYear")}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="flex list-disc flex-col gap-1 ps-5 text-caption">
                  {p.features.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
                <ul className="mt-3 flex flex-col gap-1 text-caption text-muted-foreground">
                  {p.limits.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </CardContent>
              <CardFooter>
                {!canChange || current ? null : subscribed ? (
                  <ConfirmAction
                    action={() => changePlanAction(slug, p.planVersionId, interval)}
                    trigger={t("switch")}
                    title={t("switchTitle", { plan: p.name })}
                    body={t("switchBody")}
                    confirm={t("switchConfirm")}
                    pending={t("switching")}
                    done={t("switched")}
                    variant="default"
                  />
                ) : (
                  <Button
                    size="sm"
                    disabled={pending}
                    onClick={() => run(() => subscribeAction(slug, p.planVersionId, interval))}
                  >
                    {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                    {t("subscribe")}
                  </Button>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

export function UpdateCardButton({ slug, label }: { slug: string; label: string }) {
  const { pending, run } = useRedirectAction();
  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={() => run(() => updateCardAction(slug))}>
      {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
      {label}
    </Button>
  );
}

export function PayNowButton({ slug }: { slug: string }) {
  const t = useTranslations("billing.payNow");
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await payNowAction(slug);
          if (!r.ok) toast.error(t("error"));
          else if (r.data === "paid" || r.data === "nothing_due") toast.success(t("paid"));
          else if (r.data === "no_method") toast.error(t("noMethod"));
          else toast.error(t("declined"));
        })
      }
    >
      {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
      {t("action")}
    </Button>
  );
}

export function CancelToggle({
  slug,
  cancelling,
  periodEnd,
}: {
  slug: string;
  cancelling: boolean;
  periodEnd: string;
}) {
  const t = useTranslations("billing.cancel");
  return cancelling ? (
    <ConfirmAction
      action={() => setCancelAction(slug, false)}
      trigger={t("resume")}
      title={t("resumeTitle")}
      body={t("resumeBody")}
      confirm={t("resumeConfirm")}
      pending={t("resuming")}
      done={t("resumed")}
    />
  ) : (
    <ConfirmAction
      action={() => setCancelAction(slug, true)}
      trigger={t("action")}
      title={t("title")}
      body={t("body", { date: periodEnd })}
      confirm={t("confirm")}
      pending={t("cancelling")}
      done={t("done")}
      destructive
    />
  );
}
