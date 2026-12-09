"use client";

import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Button } from "@dmhr/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dmhr/ui/components/dialog";
import { CopyIcon, KeyRoundIcon, Loader2Icon, PencilIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError, type FormState, TextField } from "@/components/form";
import { pairKioskAction, saveGeofenceAction, saveQrStationAction, unpairKioskAction } from "../../../actions";
import { FormDialog } from "../../../org-ui";

export type GeofenceDefaults = {
  id: string;
  name: string;
  latitude: string;
  longitude: string;
  radiusM: number;
  accuracyAllowanceM: number;
};

/** A circle for GPS check-in (CALCULATIONS §4.2), entered as coordinates and a radius. */
export function GeofenceDialog({
  slug,
  branchId,
  geofence,
}: {
  slug: string;
  branchId: string;
  geofence?: GeofenceDefaults;
}) {
  const t = useTranslations("organization.geofence");
  return (
    <FormDialog
      action={saveGeofenceAction.bind(null, slug)}
      trigger={
        geofence ? (
          <>
            <PencilIcon aria-hidden />
            {t("edit")}
          </>
        ) : (
          <>
            <PlusIcon aria-hidden />
            {t("add")}
          </>
        )
      }
      triggerVariant={geofence ? "ghost" : "outline"}
      triggerSize="sm"
      title={geofence ? t("editTitle") : t("addTitle")}
      description={t("description")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="branchId" value={branchId} />
          {geofence ? <input type="hidden" name="geofenceId" value={geofence.id} /> : null}
          <TextField name="name" required label={t("name")} defaultValue={geofence?.name} errors={errors("name")} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="latitude"
              dir="ltr"
              inputMode="decimal"
              required
              label={t("latitude")}
              hint={t("latitudeHint")}
              defaultValue={geofence?.latitude}
              errors={errors("latitude")}
            />
            <TextField
              name="longitude"
              dir="ltr"
              inputMode="decimal"
              required
              label={t("longitude")}
              hint={t("longitudeHint")}
              defaultValue={geofence?.longitude}
              errors={errors("longitude")}
            />
            <TextField
              name="radiusM"
              type="number"
              dir="ltr"
              required
              label={t("radius")}
              hint={t("radiusHint")}
              defaultValue={String(geofence?.radiusM ?? 100)}
              errors={errors("radiusM")}
            />
            <TextField
              name="accuracyAllowanceM"
              type="number"
              dir="ltr"
              label={t("accuracy")}
              hint={t("accuracyHint")}
              defaultValue={String(geofence?.accuracyAllowanceM ?? 50)}
              errors={errors("accuracyAllowanceM")}
            />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function QrStationDialog({
  slug,
  branchId,
  station,
}: {
  slug: string;
  branchId: string;
  station?: { id: string; name: string; rotationSeconds: number };
}) {
  const t = useTranslations("organization.kiosk");
  return (
    <FormDialog
      action={saveQrStationAction.bind(null, slug)}
      trigger={
        station ? (
          <>
            <PencilIcon aria-hidden />
            {t("edit")}
          </>
        ) : (
          <>
            <PlusIcon aria-hidden />
            {t("add")}
          </>
        )
      }
      triggerVariant={station ? "ghost" : "outline"}
      triggerSize="sm"
      title={station ? t("editTitle") : t("addTitle")}
      description={t("description")}
      submit={t("save")}
      pending={t("saving")}
      done={t("saved")}
    >
      {(errors) => (
        <>
          <input type="hidden" name="branchId" value={branchId} />
          {station ? <input type="hidden" name="qrStationId" value={station.id} /> : null}
          <TextField name="name" required label={t("name")} defaultValue={station?.name} errors={errors("name")} />
          <TextField
            name="rotationSeconds"
            type="number"
            dir="ltr"
            label={t("rotation")}
            hint={t("rotationHint")}
            defaultValue={String(station?.rotationSeconds ?? 30)}
            errors={errors("rotationSeconds")}
            className="sm:max-w-60"
          />
        </>
      )}
    </FormDialog>
  );
}

/**
 * Pairs a kiosk device. The credential is shown once, here; only its hash is kept, so a lost
 * credential means pairing again (which stops the old device at once).
 */
export function PairKioskButton({ slug, stationId, paired }: { slug: string; stationId: string; paired: boolean }) {
  const t = useTranslations("organization.kiosk");
  const [credential, setCredential] = useState<string | null>(null);
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await pairKioskAction(slug, stationId);
            if (result.ok) {
              setState(null);
              setCredential(result.data.credential);
            } else {
              setState(result);
              toast.error(t("pairFailed"));
            }
          })
        }
      >
        {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : <KeyRoundIcon aria-hidden />}
        {paired ? t("repair") : t("pair")}
      </Button>
      {state && !state.ok ? <FormError state={state} /> : null}
      <Dialog open={credential !== null} onOpenChange={(o) => (o ? null : setCredential(null))}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("credentialTitle")}</DialogTitle>
            <DialogDescription>{t("credentialDescription")}</DialogDescription>
          </DialogHeader>
          <Alert variant="warning">
            <TriangleAlertIcon aria-hidden />
            <AlertDescription>{t("credentialOnce")}</AlertDescription>
          </Alert>
          <code dir="ltr" className="block break-all rounded-md border bg-muted px-3 py-2 font-mono text-caption">
            {credential}
          </code>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={async () => {
                await navigator.clipboard.writeText(credential ?? "");
                toast.success(t("copied"));
              }}
            >
              <CopyIcon aria-hidden />
              {t("copy")}
            </Button>
            <Button onClick={() => setCredential(null)}>{t("done")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function UnpairKioskButton({ slug, stationId, name }: { slug: string; stationId: string; name: string }) {
  const t = useTranslations("organization.kiosk");
  return (
    <ConfirmAction
      action={() => unpairKioskAction(slug, stationId)}
      trigger={t("unpair")}
      title={t("unpairTitle", { name })}
      body={t("unpairBody")}
      confirm={t("unpair")}
      pending={t("unpairing")}
      done={t("unpaired")}
      destructive
      variant="ghost"
    />
  );
}
