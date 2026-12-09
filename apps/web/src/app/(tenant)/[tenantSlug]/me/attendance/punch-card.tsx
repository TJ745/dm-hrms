"use client";

import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Button } from "@dmhr/ui/components/button";
import { CircleAlertIcon, Loader2Icon, LogInIcon, LogOutIcon, PauseIcon, PlayIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { webPunchAction } from "./actions";

type PunchType = "check_in" | "check_out" | "break_start" | "break_end";

const ICON = { check_in: LogInIcon, check_out: LogOutIcon, break_start: PauseIcon, break_end: PlayIcon } as const;

type Position = { latitude: number; longitude: number; accuracyM: number } | null;

/** The browser's location, or null when the reader refuses or it isn't available in time. */
function locate(): Promise<Position> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

/**
 * Web check-in (D49): where the company allows it, the browser's location is sent with the
 * punch and the server checks it against the branch's geofence. The server's clock decides
 * the time; the device's is kept for reference only.
 */
export function PunchCard({
  slug,
  suggested,
  breaks,
}: {
  slug: string;
  /** The punch that usually comes next: check-in when not in, check-out when in. */
  suggested: PunchType;
  /** The company asks for break punches (break mode PUNCHED). */
  breaks: boolean;
}) {
  const t = useTranslations("me.attendance.punch");
  const te = useTranslations();
  const f = useFormatter();
  const [pending, start] = useTransition();
  const [running, setRunning] = useState<PunchType | null>(null);
  const [error, setError] = useState<string | null>(null);
  const types: PunchType[] = breaks ? ["check_in", "break_start", "break_end", "check_out"] : ["check_in", "check_out"];

  const send = (type: PunchType) =>
    start(async () => {
      setRunning(type);
      setError(null);
      const position = await locate();
      const result = await webPunchAction(slug, {
        type,
        latitude: position?.latitude ?? null,
        longitude: position?.longitude ?? null,
        accuracyM: position ? Math.round(position.accuracyM) : null,
        deviceTime: new Date().toISOString(),
      });
      setRunning(null);
      if (!result.ok) {
        const { messageKey, params, fieldErrors } = result.error;
        const keys = fieldErrors ? Object.values(fieldErrors).flat() : [];
        setError(keys.length > 0 ? keys.map((k) => te(k)).join(" ") : te(messageKey, params ?? {}));
        return;
      }
      const time = f.dateTime(new Date(result.data.at), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      if (result.data.status === "duplicate") toast.info(t("duplicate", { time }));
      else if (result.data.flagged) toast.warning(t("flagged", { time }));
      else toast.success(t(`done.${type}`, { time }));
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {types.map((type) => {
          const Icon = ICON[type];
          return (
            <Button
              key={type}
              size="touch"
              variant={type === suggested ? "default" : "outline"}
              disabled={pending}
              aria-disabled={pending}
              onClick={() => send(type)}
            >
              {running === type ? <Loader2Icon className="animate-spin" aria-hidden /> : <Icon aria-hidden />}
              {running === type ? t("sending") : t(`types.${type}`)}
            </Button>
          );
        })}
      </div>
      <p className="text-caption text-muted-foreground">{t("locationNote")}</p>
      {error ? (
        <Alert variant="destructive" role="alert">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
