"use client";

import { Button } from "@dmhr/ui/components/button";
import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { FormError, type FormState } from "@/components/form";
import {
  cancelTenantAction,
  extendTrialAction,
  featureOverrideAction,
  limitOverrideAction,
  openSupportSessionAction,
  reactivateTenantAction,
  requestSupportAction,
  suspendTenantAction,
} from "../../actions";
import { ActionDialog, InputField, ReasonField, SelectField } from "../../_components/forms";

export type TenantActionsProps = {
  tenantId: string;
  status: string;
  can: { suspend: boolean; billing: boolean; manage: boolean; support: boolean };
  hasApprovedGrant: boolean;
};

/** Lifecycle actions (MODULES A). Each records a reason in the platform audit log. */
export function TenantActions({ tenantId, status, can, hasApprovedGrant }: TenantActionsProps) {
  const t = useTranslations("platform.tenant.actions");
  const hidden = { tenantId };
  const closed = status === "cancelled" || status === "purged";
  return (
    <div className="flex flex-wrap gap-2">
      {can.suspend && !closed && status !== "suspended" ? (
        <ActionDialog
          trigger={t("suspend")}
          title={t("suspendTitle")}
          description={t("suspendBody")}
          action={suspendTenantAction}
          hidden={hidden}
          submit={t("suspendConfirm")}
          pending={t("working")}
          done={t("suspended")}
          destructive
        >
          <ReasonField />
        </ActionDialog>
      ) : null}
      {can.suspend && status === "suspended" ? (
        <ActionDialog
          trigger={t("reactivate")}
          title={t("reactivateTitle")}
          description={t("reactivateBody")}
          action={reactivateTenantAction}
          hidden={hidden}
          submit={t("reactivateConfirm")}
          pending={t("working")}
          done={t("reactivated")}
        >
          <ReasonField />
        </ActionDialog>
      ) : null}
      {can.billing && (status === "trialing" || status === "suspended") ? (
        <ActionDialog
          trigger={t("extendTrial")}
          title={t("extendTrialTitle")}
          description={t("extendTrialBody")}
          action={extendTrialAction}
          hidden={hidden}
          submit={t("extendTrialConfirm")}
          pending={t("working")}
          done={t("trialExtended")}
        >
          <InputField
            name="days"
            type="number"
            min={1}
            max={90}
            defaultValue="7"
            label={t("days")}
            required
            dir="ltr"
          />
          <ReasonField />
        </ActionDialog>
      ) : null}
      {can.support && !closed ? (
        <ActionDialog
          trigger={t("requestSupport")}
          title={t("requestSupportTitle")}
          description={t("requestSupportBody")}
          action={requestSupportAction}
          hidden={hidden}
          submit={t("requestSupportConfirm")}
          pending={t("working")}
          done={t("supportRequested")}
        >
          <SelectField
            name="hours"
            label={t("hours")}
            defaultValue="4"
            options={["1", "4", "24", "72"].map((h) => ({ value: h, label: t("hoursOption", { count: Number(h) }) }))}
          />
          <ReasonField />
        </ActionDialog>
      ) : null}
      {can.support && hasApprovedGrant ? <OpenSupportSession tenantId={tenantId} /> : null}
      {can.suspend && !closed ? (
        <ActionDialog
          trigger={t("cancel")}
          title={t("cancelTitle")}
          description={t("cancelBody")}
          action={cancelTenantAction}
          hidden={hidden}
          submit={t("cancelConfirm")}
          pending={t("working")}
          done={t("cancelled")}
          destructive
          triggerVariant="destructive"
        >
          <ReasonField />
        </ActionDialog>
      ) : null}
    </div>
  );
}

function OpenSupportSession({ tenantId }: { tenantId: string }) {
  const t = useTranslations("platform.tenant.actions");
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      <Button
        size="sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await openSupportSessionAction(tenantId);
            if (r && !r.ok) setState(r);
          })
        }
      >
        {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
        {t("openSupport")}
      </Button>
      <FormError state={state} />
    </div>
  );
}

/** Turns a feature on or off for this tenant, or back to what the plan says. */
export function FeatureOverrideDialog({
  tenantId,
  features,
}: {
  tenantId: string;
  features: { code: string; label: string }[];
}) {
  const t = useTranslations("platform.tenant.overrides");
  return (
    <ActionDialog
      trigger={t("featureTrigger")}
      title={t("featureTitle")}
      description={t("featureBody")}
      action={featureOverrideAction}
      hidden={{ tenantId }}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      <SelectField
        name="featureCode"
        label={t("feature")}
        options={features.map((f) => ({ value: f.code, label: f.label }))}
      />
      <SelectField
        name="state"
        label={t("state")}
        defaultValue="on"
        options={(["on", "off", "plan"] as const).map((s) => ({ value: s, label: t(`states.${s}`) }))}
      />
      <ReasonField />
    </ActionDialog>
  );
}

/** Raises, lowers or removes a limit for this tenant, or back to the plan's. */
export function LimitOverrideDialog({
  tenantId,
  limits,
}: {
  tenantId: string;
  limits: { code: string; label: string }[];
}) {
  const t = useTranslations("platform.tenant.overrides");
  return (
    <ActionDialog
      trigger={t("limitTrigger")}
      title={t("limitTitle")}
      description={t("limitBody")}
      action={limitOverrideAction}
      hidden={{ tenantId }}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      <SelectField
        name="limitCode"
        label={t("limit")}
        options={limits.map((l) => ({ value: l.code, label: l.label }))}
      />
      <SelectField
        name="mode"
        label={t("mode")}
        defaultValue="value"
        options={(["value", "unlimited", "plan"] as const).map((m) => ({ value: m, label: t(`modes.${m}`) }))}
      />
      <InputField name="value" type="number" min={0} label={t("value")} hint={t("valueHint")} dir="ltr" />
      <ReasonField />
    </ActionDialog>
  );
}
