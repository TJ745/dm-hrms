import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { FlaskConicalIcon, LockIcon } from "lucide-react";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { serverEnv } from "@/env";
import { openMoyasarCheckout } from "@/server/dal/payments";
import { getFormatter } from "@/server/format";
import { sameOriginPath } from "@/server/return-path";
import { requireSession } from "@/server/session";
import { pageRead } from "@/server/tenant-context";
import { MoyasarForm } from "./moyasar-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("moyasarPay"))("title"), robots: { index: false } };
}

/**
 * Saving a card with Moyasar (D88). Moyasar Form posts the card straight to Moyasar for a
 * 1.00 SAR verification with save_card; the payer comes back to /done, which reads the
 * payment back from Moyasar, keeps the token and voids the verification.
 */
export default async function MoyasarPayPage({ params, searchParams }: PageProps<"/pay/moyasar/[ref]">) {
  const { ref } = await params;
  const sp = await searchParams;
  const s = await requireSession(`/pay/moyasar/${ref}`);
  const view = await pageRead(openMoyasarCheckout(ref, s.user.id));
  const t = await getTranslations("moyasarPay");
  const tg = await getTranslations("testGateway");
  const f = await getFormatter();
  const locale = await getLocale();
  const ar = locale === "ar";
  const back = sameOriginPath(typeof sp.return === "string" ? sp.return : "/select-tenant");
  const callbackUrl = new URL(
    `/pay/moyasar/${ref}/done/${Buffer.from(back).toString("base64url")}`,
    serverEnv().APP_URL,
  ).toString();
  const price = view.plan ? (view.interval === "annual" ? view.plan.annualPrice : view.plan.monthlyPrice) : null;
  return (
    <main id="main" className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 px-4 py-10">
      {view.testMode ? (
        <Alert variant="warning">
          <FlaskConicalIcon aria-hidden />
          <AlertDescription>{t("testNotice")}</AlertDescription>
        </Alert>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>{tg(`purpose.${view.purpose}`)}</CardTitle>
          <CardDescription>
            {view.tenantName}
            {view.plan && price && view.interval
              ? ` · ${ar ? view.plan.nameAr : view.plan.nameEn} · ${tg(`per.${view.interval}`, { price: f.money(price) })}`
              : null}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {view.open ? (
            <>
              <p className="flex gap-2 text-muted-foreground text-sm">
                <LockIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t("notice", { amount: f.money("1.00") })}
              </p>
              {sp.status === "failed" || sp.status === "pending" ? (
                <p role="alert" className="text-destructive text-sm">
                  {t(sp.status)}
                </p>
              ) : null}
              <MoyasarForm
                publishableKey={view.publishableKey}
                callbackUrl={callbackUrl}
                checkoutRef={ref}
                description={`Dm HR card verification · ${view.tenantName}`}
                language={ar ? "ar" : "en"}
              />
            </>
          ) : (
            <p className="text-muted-foreground">{tg("closed")}</p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
