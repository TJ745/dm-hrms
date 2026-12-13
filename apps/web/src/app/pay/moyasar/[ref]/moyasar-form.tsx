"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

/** Moyasar Form, pinned (D88). The proxy allows exactly this origin on /pay/moyasar only. */
export const MOYASAR_FORM_BASE = "https://cdn.moyasar.com/mpf/1.15.0";

type MoyasarGlobal = { init(options: Record<string, unknown>): void };

function loadOnce(): Promise<MoyasarGlobal> {
  const w = window as unknown as { Moyasar?: MoyasarGlobal; dmhrMoyasar?: Promise<MoyasarGlobal> };
  w.dmhrMoyasar ??= new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = `${MOYASAR_FORM_BASE}/moyasar.css`;
    document.head.append(css);
    // Inserted by our own (nonce-trusted) bundle, so 'strict-dynamic' lets it run.
    const script = document.createElement("script");
    script.src = `${MOYASAR_FORM_BASE}/moyasar.js`;
    script.async = true;
    script.onload = () => (w.Moyasar ? resolve(w.Moyasar) : reject(new Error("Moyasar Form missing")));
    script.onerror = () => reject(new Error("Moyasar Form failed to load"));
    document.head.append(script);
  });
  return w.dmhrMoyasar;
}

export function MoyasarForm(props: {
  publishableKey: string;
  callbackUrl: string;
  checkoutRef: string;
  description: string;
  language: "ar" | "en";
}) {
  const t = useTranslations("moyasarPay");
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const { publishableKey, callbackUrl, checkoutRef, description, language } = props;

  useEffect(() => {
    let cancelled = false;
    loadOnce()
      .then((moyasar) => {
        if (cancelled || !host.current) return;
        host.current.replaceChildren();
        moyasar.init({
          element: host.current,
          language,
          // 1.00 SAR, voided once the card is saved (the smallest amount Moyasar takes).
          amount: 100,
          currency: "SAR",
          description,
          publishable_api_key: publishableKey,
          callback_url: callbackUrl,
          methods: ["creditcard"],
          supported_networks: ["mada", "visa", "mastercard"],
          credit_card: { save_card: true },
          metadata: { checkout: checkoutRef },
        });
      })
      .catch(() => setError(true));
    return () => {
      cancelled = true;
    };
  }, [publishableKey, callbackUrl, checkoutRef, description, language]);

  return (
    <div>
      {error ? <p className="text-destructive text-sm">{t("loadError")}</p> : null}
      <div ref={host} className="mysr-form" dir={language === "ar" ? "rtl" : "ltr"} aria-busy={!error}>
        <p className="text-muted-foreground text-sm">{t("loading")}</p>
      </div>
    </div>
  );
}
