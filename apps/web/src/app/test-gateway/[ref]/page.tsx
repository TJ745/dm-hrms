import { TEST_CARDS } from "@dmhr/billing";
import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { FlaskConicalIcon } from "lucide-react";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { openTestCheckout } from "@/server/dal/payments";
import { getFormatter } from "@/server/format";
import { requireSession } from "@/server/session";
import { pageRead } from "@/server/tenant-context";
import { PayButtons } from "./pay-buttons";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("testGateway"))("title"), robots: { index: false } };
}

/**
 * The test provider's hosted checkout (D34): stands in for a real gateway's card page while
 * no gateway is chosen. No card details are typed or stored: each button is a test card.
 */
export default async function TestGatewayPage({ params, searchParams }: PageProps<"/test-gateway/[ref]">) {
  const { ref } = await params;
  const sp = await searchParams;
  const s = await requireSession(`/test-gateway/${ref}`);
  const view = await pageRead(openTestCheckout(ref, s.user.id));
  const t = await getTranslations("testGateway");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  const returnUrl = typeof sp.return === "string" ? sp.return : "";
  const price = view.plan ? (view.interval === "annual" ? view.plan.annualPrice : view.plan.monthlyPrice) : null;
  return (
    <main id="main" className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 px-4 py-10">
      <Alert variant="warning">
        <FlaskConicalIcon aria-hidden />
        <AlertDescription>{t("notice")}</AlertDescription>
      </Alert>
      <Card>
        <CardHeader>
          <CardTitle>{t(`purpose.${view.purpose}`)}</CardTitle>
          <CardDescription>
            {view.tenantName}
            {view.plan && price && view.interval
              ? ` · ${ar ? view.plan.nameAr : view.plan.nameEn} · ${t(`per.${view.interval}`, { price: f.money(price) })}`
              : null}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {view.open ? (
            <PayButtons
              refId={ref}
              returnUrl={returnUrl}
              cards={(Object.keys(TEST_CARDS) as (keyof typeof TEST_CARDS)[]).map((code) => ({
                code,
                number: TEST_CARDS[code].number,
              }))}
            />
          ) : (
            <p className="text-muted-foreground">{t("closed")}</p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
