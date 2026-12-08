import { FEATURE_CODES } from "@dmhr/permissions";
import { Badge } from "@dmhr/ui/components/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { LIMIT_CODES } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { DateTime } from "@/components/dates";
import { PageHeader } from "@/components/page-header";
import { supportSessionSlug, tenant } from "@/server/dal/platform/console";
import { getPlatformContext, platformAllows, platformRead } from "@/server/dal/platform/context";
import { getFormatter } from "@/server/format";
import { TENANT_STATUS_VARIANT, ZATCA_STATUS_VARIANT } from "../../_components/status";
import { FeatureOverrideDialog, LimitOverrideDialog, TenantActions } from "./tenant-actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("platform.tenant"))("title") };
}

/** One tenant: subscription, usage against limits, overrides, invoices, support grants, history. */
export default async function TenantPage({ params }: PageProps<"/platform/tenants/[tenantId]">) {
  const { tenantId } = await params;
  const ctx = await getPlatformContext();
  const id = await platformRead(() => z.uuid().parse(tenantId));
  const d = await platformRead(() => tenant(ctx, id));
  const can = {
    suspend: platformAllows(ctx, "platform.tenant.suspend"),
    billing: platformAllows(ctx, "platform.billing.manage"),
    manage: platformAllows(ctx, "platform.tenant.manage"),
    support: platformAllows(ctx, "platform.support.request"),
  };
  const grantSlug = can.support ? await supportSessionSlug(ctx, d.id) : null;
  const t = await getTranslations("platform.tenant");
  const tStatus = await getTranslations("platform.tenantStatus");
  const tBilling = await getTranslations("billing");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";

  const featureOverride = new Map(d.featureOverrides.map((o) => [o.code, o]));
  const limitOverride = new Map(d.limitOverrides.map((o) => [o.code, o]));
  const limitValue = (v: number | null | undefined) => (v === null || v === undefined ? t("unlimited") : f.number(v));

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {d.name}
            <Badge variant={TENANT_STATUS_VARIANT[d.status]}>{tStatus(d.status)}</Badge>
          </span>
        }
        description={
          <>
            <bdi className="font-mono">{d.slug}</bdi> · {t("created")} <DateTime value={d.createdAt} withTime={false} />
          </>
        }
      />
      <TenantActions tenantId={d.id} status={d.status} can={can} hasApprovedGrant={grantSlug !== null} />
      {d.suspendedReason ? (
        <p className="text-muted-foreground">
          {t("suspendedReason")}: {d.suspendedReason}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("subscription")}</CardTitle>
          </CardHeader>
          <CardContent>
            {d.subscription ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
                <dt className="text-muted-foreground">{t("plan")}</dt>
                <dd>
                  {ar ? d.subscription.planNameAr : d.subscription.planNameEn}{" "}
                  <span className="text-caption text-muted-foreground">v{d.subscription.planVersion}</span>
                </dd>
                <dt className="text-muted-foreground">{t("billingStatus")}</dt>
                <dd>
                  {tBilling(`status.${d.subscription.status}`)}
                  {d.subscription.suspensionCause ? ` (${t(`causes.${d.subscription.suspensionCause}`)})` : ""}
                </dd>
                <dt className="text-muted-foreground">{t("interval")}</dt>
                <dd>{d.subscription.interval ? tBilling(`plans.${d.subscription.interval}`) : "—"}</dd>
                {d.trialEndsAt ? (
                  <>
                    <dt className="text-muted-foreground">{t("trialEnds")}</dt>
                    <dd>
                      <DateTime value={d.trialEndsAt} />
                    </dd>
                  </>
                ) : null}
                {d.subscription.currentPeriodEnd ? (
                  <>
                    <dt className="text-muted-foreground">{t("periodEnd")}</dt>
                    <dd>
                      <DateTime value={d.subscription.currentPeriodEnd} withTime={false} />
                      {d.subscription.cancelAtPeriodEnd ? ` · ${t("cancelling")}` : ""}
                    </dd>
                  </>
                ) : null}
                {d.subscription.pastDueSince ? (
                  <>
                    <dt className="text-muted-foreground">{t("pastDueSince")}</dt>
                    <dd>
                      <DateTime value={d.subscription.pastDueSince} />
                    </dd>
                  </>
                ) : null}
                <dt className="text-muted-foreground">{t("card")}</dt>
                <dd>
                  {d.subscription.card ? (
                    <bdi dir="ltr">
                      {d.subscription.card.brand} ···· {d.subscription.card.last4}
                    </bdi>
                  ) : (
                    "—"
                  )}
                </dd>
                {d.purgeAfter ? (
                  <>
                    <dt className="text-muted-foreground">{t("purgeAfter")}</dt>
                    <dd>
                      <DateTime value={d.purgeAfter} withTime={false} />
                    </dd>
                  </>
                ) : null}
              </dl>
            ) : (
              <p className="text-muted-foreground">{t("noSubscription")}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("people")}</CardTitle>
            <CardDescription>{t("members", { count: d.members })}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div>
              <p className="font-medium">{t("owners")}</p>
              {d.owners.length === 0 ? (
                <p className="text-muted-foreground">{t("noOwners")}</p>
              ) : (
                <ul>
                  {d.owners.map((o) => (
                    <li key={o.email}>
                      {o.name} · <bdi dir="ltr">{o.email}</bdi>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {d.openOwnerInvitation ? (
              <p className="text-muted-foreground">
                {t("ownerInvited", { email: d.openOwnerInvitation.email })}{" "}
                <DateTime value={d.openOwnerInvitation.expiresAt} />
              </p>
            ) : null}
            {d.billingProfile ? (
              <div>
                <p className="font-medium">{t("billingProfile")}</p>
                <p>
                  {d.billingProfile.legalName}
                  {d.billingProfile.vatNumber ? (
                    <>
                      {" · "}
                      <bdi dir="ltr">{d.billingProfile.vatNumber}</bdi>
                    </>
                  ) : null}
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("limits")}</CardTitle>
            <CardDescription>{d.usage ? t("usageAsOf", { date: f.date(d.usage.date) }) : t("noUsage")}</CardDescription>
            {can.manage ? (
              <CardAction>
                <LimitOverrideDialog
                  tenantId={d.id}
                  limits={LIMIT_CODES.map((c) => ({ code: c, label: tBilling(`limits.${c}`) }))}
                />
              </CardAction>
            ) : null}
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("limit")}</TableHead>
                  <TableHead>{t("used")}</TableHead>
                  <TableHead>{t("planValue")}</TableHead>
                  <TableHead>{t("override")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {LIMIT_CODES.map((c) => {
                  const o = limitOverride.get(c);
                  return (
                    <TableRow key={c}>
                      <TableCell>{tBilling(`limits.${c}`)}</TableCell>
                      <TableCell className="tabular">{d.usage ? f.number(d.usage.values[c]) : "—"}</TableCell>
                      <TableCell className="tabular">{limitValue(d.planLimits[c])}</TableCell>
                      <TableCell className="tabular" title={o?.reason}>
                        {o ? limitValue(o.value) : "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("features")}</CardTitle>
            {can.manage ? (
              <CardAction>
                <FeatureOverrideDialog
                  tenantId={d.id}
                  features={FEATURE_CODES.map((c) => ({ code: c, label: tBilling(`features.${c}`) }))}
                />
              </CardAction>
            ) : null}
          </CardHeader>
          <CardContent>
            <ul className="grid gap-1 sm:grid-cols-2">
              {FEATURE_CODES.map((c) => {
                const o = featureOverride.get(c);
                const inPlan = d.planFeatures.includes(c);
                const on = o ? o.enabled : inPlan;
                return (
                  <li key={c} className="flex items-center justify-between gap-2" title={o?.reason}>
                    <span>{tBilling(`features.${c}`)}</span>
                    <Badge variant={on ? "success" : "neutral"}>
                      {on ? t("on") : t("off")}
                      {o ? ` · ${t("overridden")}` : ""}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      </div>

      {platformAllows(ctx, "platform.billing.view") ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("invoices")}</CardTitle>
          </CardHeader>
          <CardContent>
            {d.invoices.length === 0 ? (
              <p className="text-muted-foreground">{t("noInvoices")}</p>
            ) : (
              <Table>
                <TableBody>
                  {d.invoices.map((i) => (
                    <TableRow key={i.id}>
                      <TableCell>
                        <bdi className="font-mono">{i.number}</bdi>
                      </TableCell>
                      <TableCell>{tBilling(`invoices.kinds.${i.kind}`)}</TableCell>
                      <TableCell>{i.issuedAt ? <DateTime value={i.issuedAt} withTime={false} /> : "—"}</TableCell>
                      <TableCell className="text-end tabular">{f.money(i.total)}</TableCell>
                      <TableCell>{tBilling(`invoices.statuses.${i.status}`)}</TableCell>
                      <TableCell>
                        <Badge variant={ZATCA_STATUS_VARIANT[i.zatcaStatus]}>
                          {tBilling(`invoices.zatcaStatuses.${i.zatcaStatus}`)}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("supportGrants")}</CardTitle>
          </CardHeader>
          <CardContent>
            {d.grants.length === 0 ? (
              <p className="text-muted-foreground">{t("noGrants")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {d.grants.map((g) => (
                  <li key={g.id} className="flex flex-col">
                    <span>
                      {g.requester} · {t(`grantStatus.${g.status}`)}
                    </span>
                    <span className="text-caption text-muted-foreground">
                      <DateTime value={g.requestedAt} /> · {g.reason}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        {platformAllows(ctx, "platform.audit.view") ? (
          <Card>
            <CardHeader>
              <CardTitle>{t("history")}</CardTitle>
              <CardAction>
                <Link href={`/platform/activity?tenantId=${d.id}`} className="text-caption hover:underline">
                  {t("allHistory")}
                </Link>
              </CardAction>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-2">
                {d.activity.map((a) => (
                  <li key={a.id} className="flex flex-col">
                    <bdi className="font-mono text-caption">{a.action}</bdi>
                    <span className="text-caption text-muted-foreground">
                      <DateTime value={a.occurredAt} />
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </>
  );
}
