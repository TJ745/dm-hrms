import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { FlaskConicalIcon, TriangleAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { billingOverview } from "@/server/dal/billing";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CancelToggle, PayNowButton, type PlanCard, PlanChooser, ProfileForm, UpdateCardButton } from "./billing-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("billing"))("title") };
}

const STATUS_VARIANT = {
  trialing: "info",
  active: "success",
  past_due: "warning",
  suspended: "danger",
  cancelled: "neutral",
} as const;

const ZATCA_VARIANT = { pending: "neutral", cleared: "success", rejected: "danger" } as const;

/** Plan, usage, payment card, invoices and the buyer details (MODULES A). */
export default async function BillingPage({ params }: PageProps<"/[tenantSlug]/billing">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const b = await pageRead(billingOverview(appDb(), ctx));
  const t = await getTranslations("billing");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;

  const subscribed = b.interval !== null && (b.status === "active" || b.status === "past_due");
  const trialOver = b.status === "suspended" && b.suspensionCause === "trial_expired";
  const paymentSuspended = b.status === "suspended" && b.suspensionCause === "payment_failed";
  const canChange = subscribed ? b.status === "active" : b.status === "trialing" || trialOver;
  const cancelled = b.status === "cancelled";
  const cancellable = subscribed && b.status === "active" && b.currentPeriodEnd !== null;

  const limitText = (code: string, value: number | null | undefined) =>
    value === null || value === undefined
      ? t("limits.unlimited", { item: t(`limits.${code}`) })
      : t("limits.upTo", { item: t(`limits.${code}`), value: f.number(value) });

  const plans: PlanCard[] = b.plans.map((p) => ({
    planVersionId: p.planVersionId,
    name: ar ? p.nameAr : p.nameEn,
    monthly: f.money(p.monthlyPrice),
    annual: f.money(p.annualPrice),
    features: p.features.map((code) => t(`features.${code}`)),
    limits: (["active_employees", "admin_users", "companies", "branches", "storage_gb"] as const).map((c) =>
      limitText(c, p.limits[c]),
    ),
  }));

  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />

      {b.testMode ? (
        <Alert variant="info">
          <FlaskConicalIcon aria-hidden />
          <AlertDescription>{t("testMode")}</AlertDescription>
        </Alert>
      ) : null}
      {b.status === "past_due" || paymentSuspended ? (
        <Alert variant="warning" role="alert">
          <TriangleAlertIcon aria-hidden />
          <AlertDescription>{paymentSuspended ? t("alerts.paymentSuspended") : t("alerts.pastDue")}</AlertDescription>
        </Alert>
      ) : trialOver ? (
        <Alert variant="warning" role="alert">
          <TriangleAlertIcon aria-hidden />
          <AlertDescription>{t("alerts.trialOver")}</AlertDescription>
        </Alert>
      ) : b.status === "suspended" ? (
        <Alert variant="warning" role="alert">
          <TriangleAlertIcon aria-hidden />
          <AlertDescription>{t("alerts.platformSuspended")}</AlertDescription>
        </Alert>
      ) : cancelled && b.purgeAfter ? (
        <Alert variant="warning" role="alert">
          <TriangleAlertIcon aria-hidden />
          <AlertDescription>{t("alerts.cancelled", { date: f.date(b.purgeAfter) })}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              {ar ? b.planNameAr : b.planNameEn}
              <Badge variant={STATUS_VARIANT[b.status as keyof typeof STATUS_VARIANT] ?? "neutral"}>
                {t(`status.${b.status}`)}
              </Badge>
            </CardTitle>
            <CardDescription>
              {b.status === "trialing" && b.trialEndsAt
                ? t("trialEnds", { date: f.date(b.trialEndsAt) })
                : subscribed && b.currentPeriodEnd
                  ? b.cancelAtPeriodEnd
                    ? t("endsOn", { date: f.date(b.currentPeriodEnd) })
                    : t("renewsOn", { date: f.date(b.currentPeriodEnd), interval: t(`plans.${b.interval}`) })
                  : null}
            </CardDescription>
            {cancellable && b.currentPeriodEnd ? (
              <CardAction>
                <CancelToggle slug={slug} cancelling={b.cancelAtPeriodEnd} periodEnd={f.date(b.currentPeriodEnd)} />
              </CardAction>
            ) : null}
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{t("card.title")}</p>
                <p className="text-muted-foreground">
                  {b.card ? (
                    <bdi dir="ltr">
                      {t("card.summary", {
                        brand: b.card.brand,
                        last4: b.card.last4,
                        exp: `${String(b.card.expMonth).padStart(2, "0")}/${b.card.expYear}`,
                      })}
                    </bdi>
                  ) : (
                    t("card.none")
                  )}
                </p>
              </div>
              {subscribed || paymentSuspended ? (
                <UpdateCardButton slug={slug} label={b.card ? t("card.update") : t("card.add")} />
              ) : null}
            </div>
            {b.unpaid > 0 && (subscribed || paymentSuspended) ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
                <p>{t("unpaid", { count: b.unpaid })}</p>
                <PayNowButton slug={slug} />
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("usage.title")}</CardTitle>
            <CardDescription>{t("usage.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-3">
              {b.usage.map((u) => {
                const pct = u.limit ? Math.min(100, Math.round((u.used / u.limit) * 100)) : 0;
                return (
                  <li key={u.code} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span>{t(`limits.${u.code}`)}</span>
                      <span className="tabular text-muted-foreground">
                        {u.limit === null
                          ? t("usage.ofUnlimited", { used: f.number(u.used) })
                          : t("usage.of", { used: f.number(u.used), limit: f.number(u.limit) })}
                      </span>
                    </div>
                    {u.limit !== null ? (
                      <div
                        className="h-1.5 overflow-hidden rounded-full bg-muted"
                        role="meter"
                        aria-label={t(`limits.${u.code}`)}
                        aria-valuemin={0}
                        aria-valuemax={u.limit}
                        aria-valuenow={u.used}
                      >
                        <div
                          className={
                            u.state === "reached"
                              ? "h-full bg-danger"
                              : u.state === "warning"
                                ? "h-full bg-warning"
                                : "h-full bg-primary"
                          }
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    ) : null}
                    {u.state !== "ok" ? (
                      <p className={u.state === "reached" ? "text-caption text-danger" : "text-caption text-warning"}>
                        {u.state === "reached" ? t("usage.reached") : t("usage.near")}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      </div>

      {cancelled ? null : (
        <section className="flex flex-col gap-3" aria-labelledby="plans-heading">
          <h2 id="plans-heading" className="text-h2 font-semibold">
            {t("plans.title")}
          </h2>
          <p className="text-muted-foreground">{t("plans.description")}</p>
          <PlanChooser
            slug={slug}
            plans={plans}
            currentVersionId={b.planVersionId}
            currentInterval={b.interval}
            subscribed={subscribed}
            canChange={canChange}
          />
        </section>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("profile.title")}</CardTitle>
          <CardDescription>{t("profile.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm slug={slug} profile={b.profile} disabled={cancelled} />
        </CardContent>
      </Card>

      <section className="flex flex-col gap-3" aria-labelledby="invoices-heading">
        <h2 id="invoices-heading" className="text-h2 font-semibold">
          {t("invoices.title")}
        </h2>
        {b.invoices.length === 0 ? (
          <EmptyState title={t("invoices.empty")} body={t("invoices.emptyBody")} />
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("invoices.number")}</TableHead>
                  <TableHead>{t("invoices.date")}</TableHead>
                  <TableHead>{t("invoices.kind")}</TableHead>
                  <TableHead className="text-end">{t("invoices.total")}</TableHead>
                  <TableHead>{t("invoices.status")}</TableHead>
                  <TableHead>{t("invoices.zatca")}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t("invoices.download")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {b.invoices.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>
                      <bdi className="font-mono">{i.number}</bdi>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {i.issuedAt ? <DateTime value={i.issuedAt} withTime={false} /> : "—"}
                    </TableCell>
                    <TableCell>{t(`invoices.kinds.${i.kind}`)}</TableCell>
                    <TableCell className="text-end tabular">{f.money(i.total)}</TableCell>
                    <TableCell>{t(`invoices.statuses.${i.status}`)}</TableCell>
                    <TableCell>
                      <Badge variant={ZATCA_VARIANT[i.zatcaStatus as keyof typeof ZATCA_VARIANT] ?? "neutral"}>
                        {t(`invoices.zatcaStatuses.${i.zatcaStatus}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {i.hasPdf ? (
                        <Button asChild variant="link" size="sm">
                          <a href={`/${slug}/billing/invoices/${i.id}/pdf`}>{t("invoices.pdf")}</a>
                        </Button>
                      ) : null}
                      {i.zatcaStatus === "cleared" ? (
                        <Button asChild variant="link" size="sm">
                          <a href={`/${slug}/billing/invoices/${i.id}/xml`}>{t("invoices.xml")}</a>
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </>
  );
}
