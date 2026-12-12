import "@/server/dal/subjects";
import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Day, DateTime } from "@/components/dates";
import { PageHeader } from "@/components/page-header";
import { getHrRequest } from "@/server/dal/engagement/hr-requests";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { Section } from "../../employees/record-sections";
import { FulfilDialog, WithdrawHrRequestButton } from "../request-forms";
import { HR_REQUEST_VARIANT } from "../shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("hrRequests"))("detail.title") };
}

/**
 * One HR request (D66): the answers, its approval and HR's response. The employee who asked and
 * HR in scope see it; to everyone else it doesn't exist.
 */
export default async function HrRequestPage({ params }: PageProps<"/[tenantSlug]/requests/[requestId]">) {
  const { tenantSlug, requestId } = await params;
  if (!uuid.safeParse(requestId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const r = await pageRead(getHrRequest(appDb(), ctx, requestId));
  const t = await getTranslations("hrRequests");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const back = r.own && !r.canFulfil ? `/${slug}/me/requests` : `/${slug}/requests`;
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={back}>
        {t("detail.back")}
      </Link>
      <PageHeader
        title={ar ? r.typeNameAr : r.typeNameEn}
        description={
          <Badge variant={HR_REQUEST_VARIANT[r.status as keyof typeof HR_REQUEST_VARIANT] ?? "neutral"}>
            {t(`statuses.${r.status}`)}
          </Badge>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {r.workflowInstanceId ? (
              <Button asChild variant="outline">
                <Link href={`/${slug}/approvals/${r.workflowInstanceId}`}>{t("detail.approval")}</Link>
              </Button>
            ) : null}
            {r.canWithdraw ? <WithdrawHrRequestButton slug={slug} requestId={r.id} /> : null}
            {r.canFulfil ? <FulfilDialog slug={slug} requestId={r.id} requiresFile={r.requiresResponseFile} /> : null}
          </div>
        }
      />
      <Section title={t("detail.details")}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          {!r.own ? (
            <>
              <dt className="text-muted-foreground">{t("fields.employee")}</dt>
              <dd>
                {ar ? r.employeeNameAr : r.employeeNameEn} · <bdi className="font-mono">{r.employeeNumber}</bdi>
              </dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">{t("fields.submitted")}</dt>
          <dd>
            <DateTime value={r.createdAt} />
          </dd>
          {r.answers.map((a) => (
            <div key={a.key} className="contents">
              <dt className="text-muted-foreground">{ar ? a.labelAr : a.labelEn}</dt>
              <dd className="whitespace-pre-wrap">
                {a.value === null ? "—" : a.kind === "date" ? <Day value={a.value} /> : a.display}
              </dd>
            </div>
          ))}
        </dl>
      </Section>
      {r.status === "fulfilled" ? (
        <Section title={t("detail.response")}>
          <div className="flex flex-col gap-3">
            {r.fulfilledAt ? (
              <p className="text-muted-foreground">
                {t("detail.fulfilledAt")} <DateTime value={r.fulfilledAt} />
              </p>
            ) : null}
            {r.responseNote ? <p className="whitespace-pre-wrap">{r.responseNote}</p> : null}
            {r.hasResponseFile ? (
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline">
                  <a href={`/${slug}/requests/${r.id}/response`} target="_blank" rel="noopener">
                    {t("detail.view")}
                  </a>
                </Button>
                <Button asChild>
                  <a href={`/${slug}/requests/${r.id}/response?download=1`}>{t("detail.download")}</a>
                </Button>
              </div>
            ) : null}
          </div>
        </Section>
      ) : null}
    </>
  );
}
