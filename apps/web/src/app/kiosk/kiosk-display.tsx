"use client";

import { Button } from "@dmhr/ui/components/button";
import { Input } from "@dmhr/ui/components/input";
import { Label } from "@dmhr/ui/components/label";
import { CircleAlertIcon, WifiOffIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { encode } from "uqr";

const STORAGE_KEY = "dmhr.kiosk.credential";
const CHANGED = "dmhr-kiosk-credential";

/** The credential kept on this device (localStorage), as an external store. */
function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}
function storeCredential(value: string | null) {
  if (value === null) window.localStorage.removeItem(STORAGE_KEY);
  else window.localStorage.setItem(STORAGE_KEY, value);
  window.dispatchEvent(new Event(CHANGED));
}
const POLL_MS = 5_000;

type Token = {
  token: string;
  expiresAt: string;
  rotationSeconds: number;
  stationName: string;
  branchNameAr: string;
  branchNameEn: string;
};

type Status = "loading" | "ready" | "unpaired" | "offline";

/** The QR code drawn as SVG squares (no HTML injection, crisp at any size). */
function QrCode({ value, label }: { value: string; label: string }) {
  const qr = useMemo(() => encode(value, { ecc: "M", border: 2 }), [value]);
  const path = useMemo(() => {
    const parts: string[] = [];
    qr.data.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (dark) parts.push(`M${x} ${y}h1v1h-1z`);
      }),
    );
    return parts.join("");
  }, [qr]);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      shapeRendering="crispEdges"
      className="aspect-square w-full max-w-[min(70vh,90vw)] bg-white"
    >
      <rect width={qr.size} height={qr.size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/**
 * Pairs once with the station's credential (shown to HR when the station was created), keeps it
 * on this device only, and asks the server for the current token every few seconds.
 */
export function KioskDisplay() {
  const t = useTranslations("kiosk");
  const ar = useLocale() === "ar";
  const inputId = useId();
  // undefined on the server: nothing renders until the browser's storage is read.
  const credential = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(STORAGE_KEY),
    () => undefined,
  );
  const [draft, setDraft] = useState("");
  const [token, setToken] = useState<Token | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  // Bumped on each pairing, so the same credential entered again is tried again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!credential) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const res = await fetch("/api/kiosk/token", {
          headers: { authorization: `Bearer ${credential}` },
          cache: "no-store",
        });
        if (stopped) return;
        if (res.status === 401) {
          setStatus("unpaired");
          setToken(null);
          return; // stop polling until paired again
        }
        if (!res.ok) throw new Error(String(res.status));
        setToken((await res.json()) as Token);
        setStatus("ready");
      } catch {
        if (stopped) return;
        setStatus("offline");
        // Keep showing the last code until it expires; the server refuses it after that anyway.
        setToken((prev) => (prev && new Date(prev.expiresAt).getTime() > Date.now() ? prev : null));
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [credential, attempt]);

  const pair = (value: string) => {
    const v = value.trim();
    if (!v) return;
    setStatus("loading");
    setDraft("");
    setAttempt((n) => n + 1);
    storeCredential(v);
  };
  const unpair = () => {
    storeCredential(null);
    setToken(null);
    setStatus("loading");
  };

  if (credential === undefined) return null;

  if (!credential || status === "unpaired") {
    return (
      <main id="main" className="flex min-h-dvh items-center justify-center p-6">
        <form
          className="flex w-full max-w-md flex-col gap-4 rounded-lg border bg-card p-6"
          onSubmit={(e) => {
            e.preventDefault();
            pair(draft);
          }}
        >
          <h1 className="text-h2 font-semibold">{t("pairTitle")}</h1>
          {status === "unpaired" ? (
            <p role="alert" className="flex items-start gap-2 text-danger">
              <CircleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t("unpaired")}
            </p>
          ) : null}
          <p className="text-muted-foreground">{t("pairBody")}</p>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={inputId}>{t("credential")}</Label>
            <Input
              id={inputId}
              type="password"
              dir="ltr"
              autoComplete="off"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              required
            />
          </div>
          <div>
            <Button type="submit">{t("pair")}</Button>
          </div>
        </form>
      </main>
    );
  }

  return (
    <main id="main" className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background p-6 text-center">
      {token ? (
        <>
          <div className="flex flex-col gap-1">
            <h1 className="text-h1 font-semibold">{ar ? token.branchNameAr : token.branchNameEn}</h1>
            <p className="text-muted-foreground">{token.stationName}</p>
          </div>
          <QrCode value={token.token} label={t("qrLabel")} />
          <p className="text-h3">{t("scan")}</p>
          <p className="text-caption text-muted-foreground">{t("rotates", { seconds: token.rotationSeconds })}</p>
        </>
      ) : (
        <p className="text-h3 text-muted-foreground">{t("loading")}</p>
      )}
      {status === "offline" ? (
        <p role="status" className="flex items-center gap-2 text-warning">
          <WifiOffIcon className="size-4" aria-hidden />
          {t("offline")}
        </p>
      ) : null}
      <Button variant="ghost" size="sm" onClick={unpair}>
        {t("unpair")}
      </Button>
    </main>
  );
}
