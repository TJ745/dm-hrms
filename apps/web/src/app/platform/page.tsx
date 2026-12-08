import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { PageHeader } from "@/components/page-header";
import { dashboard } from "@/server/dal/platform/console";
import { getPlatformContext, platformAllows, platformRead } from "@/server/dal/platform/context";
import { getFormatter } from "@/server/format";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("platform.dashboard"))("title") };
}

const STATUSES = ["trialing", "active", "past_due", "suspended", "cancelled", "pending_verification"] as const;

/** Tenants by status, revenue, trials ending, overdue accounts, ZATCA queue (MODULES A). */
export default async function PlatformDashboard() {
  const ctx = await getPlatformContext();
  const d = await platformRead(() => dashboard(ctx));
  const t = await getTranslations("platform.dashboard");
  const tStatus = await getTranslations("platform.tenantStatus");
  const f = await getFormatter();
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {platformAllows(ctx, "platform.billing.view") ? (
          <Stat label={t("mrr")} value={f.money(d.mrr)} hint={t("mrrHint")} />
        ) : null}
        <Stat label={t("signups")} value={f.number(d.signups)} hint={t("signupsHint")} />
        <Stat label={t("zatcaPending")} value={f.number(d.zatcaPending)} href="/platform/invoices?zatca=pending" />
        <Stat label={t("zatcaRejected")} value={f.number(d.zatcaRejected)} href="/platform/invoices?zatca=rejected" />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t("byStatus")}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {STATUSES.map((s) => (
              <div key={s} className="flex flex-col gap-1">
                <dt className="text-caption text-muted-foreground">{tStatus(s)}</dt>
                <dd className="text-h3 font-semibold tabular">
                  <Link href={`/platform/tenants?status=${s}`} className="hover:underline">
                    {f.number(d.byStatus[s] ?? 0)}
                  </Link>
                </dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("trialsEnding")}</CardTitle>
          </CardHeader>
          <CardContent>
            {d.trialsEnding.length === 0 ? (
              <p className="text-muted-foreground">{t("none")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {d.trialsEnding.map((x) => (
                  <li key={x.id} className="flex justify-between gap-2">
                    <Link href={`/platform/tenants/${x.id}`} className="hover:underline">
                      {x.name}
                    </Link>
                    {x.trialEndsAt ? <DateTime value={x.trialEndsAt} withTime={false} /> : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("pastDue")}</CardTitle>
          </CardHeader>
          <CardContent>
            {d.pastDue.length === 0 ? (
              <p className="text-muted-foreground">{t("none")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {d.pastDue.map((x) => (
                  <li key={x.id} className="flex justify-between gap-2">
                    <Link href={`/platform/tenants/${x.id}`} className="hover:underline">
                      {x.name}
                    </Link>
                    {x.since ? <DateTime value={x.since} withTime={false} /> : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Stat({ label, value, hint, href }: { label: string; value: string; hint?: string; href?: string }) {
  const body = <p className="text-h2 font-semibold tabular">{value}</p>;
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        {href ? (
          <Link href={href} className="hover:underline">
            {body}
          </Link>
        ) : (
          body
        )}
        {hint ? <p className="text-caption text-muted-foreground">{hint}</p> : null}
      </CardHeader>
    </Card>
  );
}
