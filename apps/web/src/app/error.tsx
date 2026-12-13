"use client";

import { Button } from "@dmhr/ui/components/button";
import * as Sentry from "@sentry/nextjs";
import { useTranslations } from "next-intl";
import { useEffect } from "react";

/**
 * Unexpected errors (DESIGN_SYSTEM §7.3): plain words, a retry, and the reference that matches
 * the server log entry. Expected outcomes never reach this page; actions return them.
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations("states.error");
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <main
      id="main"
      role="alert"
      className="mx-auto flex min-h-[60dvh] max-w-lg flex-col items-center justify-center gap-4 px-6 text-center"
    >
      <h1 className="text-h1 font-semibold">{t("title")}</h1>
      <p className="text-muted-foreground">{t("body")}</p>
      <Button onClick={() => retry()}>{t("retry")}</Button>
      {digest ? (
        <p className="text-caption text-muted-foreground">
          {t.rich("reference", { ref: () => <bdi className="font-mono select-all">{digest}</bdi> })}
        </p>
      ) : null}
    </main>
  );
}
