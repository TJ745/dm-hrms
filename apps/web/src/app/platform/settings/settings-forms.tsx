"use client";

import { Checkbox } from "@dmhr/ui/components/checkbox";
import { Label } from "@dmhr/ui/components/label";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { onboardZatcaAction, saveMaintenanceAction, saveSellerAction } from "../actions";
import { ActionForm, InputField, SelectField, TextAreaField } from "../_components/forms";

type Seller = {
  nameAr: string;
  nameEn: string;
  vatNumber: string;
  crNumber: string;
  address: { street: string; buildingNumber: string; district: string; city: string; postalCode: string };
} | null;

/** The company selling Dm HR, printed on every invoice and in the ZATCA certificate request. */
export function SellerForm({ seller }: { seller: Seller }) {
  const t = useTranslations("platform.settings.seller");
  const tp = useTranslations("billing.profile");
  return (
    <ActionForm action={saveSellerAction} submit={t("save")} pending={t("saving")} done={t("saved")}>
      <div className="grid gap-4 sm:grid-cols-2">
        <InputField name="nameAr" label={t("nameAr")} required dir="rtl" defaultValue={seller?.nameAr} />
        <InputField name="nameEn" label={t("nameEn")} required dir="ltr" defaultValue={seller?.nameEn} />
        <InputField
          name="vatNumber"
          label={tp("vatNumber")}
          hint={tp("vatHint")}
          required
          dir="ltr"
          defaultValue={seller?.vatNumber}
        />
        <InputField name="crNumber" label={tp("crNumber")} required dir="ltr" defaultValue={seller?.crNumber} />
        <InputField name="street" label={tp("street")} required defaultValue={seller?.address.street} />
        <InputField
          name="building"
          label={tp("building")}
          hint={tp("buildingHint")}
          required
          dir="ltr"
          defaultValue={seller?.address.buildingNumber}
        />
        <InputField name="district" label={tp("district")} required defaultValue={seller?.address.district} />
        <InputField name="city" label={tp("city")} required defaultValue={seller?.address.city} />
        <InputField
          name="postalCode"
          label={tp("postalCode")}
          required
          dir="ltr"
          defaultValue={seller?.address.postalCode}
        />
      </div>
    </ActionForm>
  );
}

export function MaintenanceForm({
  value,
}: {
  value: { enabled: boolean; messageAr: string; messageEn: string } | null;
}) {
  const t = useTranslations("platform.settings.maintenance");
  const id = useId();
  return (
    <ActionForm action={saveMaintenanceAction} submit={t("save")} pending={t("saving")} done={t("saved")}>
      <div className="flex items-center gap-2">
        <Checkbox id={id} name="enabled" defaultChecked={value?.enabled ?? false} />
        <Label htmlFor={id}>{t("enabled")}</Label>
      </div>
      <TextAreaField name="messageAr" label={t("messageAr")} defaultValue={value?.messageAr} maxLength={300} />
      <TextAreaField name="messageEn" label={t("messageEn")} defaultValue={value?.messageEn} maxLength={300} />
    </ActionForm>
  );
}

/** Registers a new e-invoicing unit with ZATCA using a one-time password from the Fatoora portal (D35). */
export function ZatcaOnboardForm() {
  const t = useTranslations("platform.settings.zatca");
  return (
    <ActionForm action={onboardZatcaAction} submit={t("onboard")} pending={t("onboarding")} done={t("onboarded")}>
      <SelectField
        name="environment"
        label={t("environment")}
        defaultValue="developer_portal"
        options={(["developer_portal", "simulation", "core"] as const).map((e) => ({
          value: e,
          label: t(`environments.${e}`),
        }))}
      />
      <InputField
        name="otp"
        label={t("otp")}
        hint={t("otpHint")}
        required
        dir="ltr"
        inputMode="numeric"
        autoComplete="one-time-code"
      />
    </ActionForm>
  );
}
