import { Button } from "@dmhr/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { allows, usable } from "@/server/context";
import { teamDashboard } from "@/server/dal/engagement/team";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { Section } from "../employees/record-sections";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("team"))("title") };
}

/** The manager's team dashboard (MODULES N): their reporting line only. */
export default async function TeamPage({ params }: PageProps<"/[tenantSlug]/team">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!allows(ctx, "team.dashboard.view")) notFound();
  const d = await pageRead(teamDashboard(appDb(), ctx));
  const t = await getTranslations("team");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const name = (p: { nameAr: string; nameEn: string }) => (ar ? p.nameAr : p.nameEn);
  const person = (p: { employeeId: string; nameAr: string; nameEn: string }) =>
    allows(ctx, "team.employee.view") ? (
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/employees/${p.employeeId}`}>
        {name(p)}
      </Link>
    ) : (
      name(p)
    );
  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description", { count: d.size })}
        actions={
          usable(ctx, "team.report.view") ? (
            <Button asChild variant="outline">
              <Link href={`/${slug}/team/report`}>{t("report.open")}</Link>
            </Button>
          ) : null
        }
      />
      {d.size === 0 ? (
        <EmptyState title={t("empty")} body={t("emptyBody")} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {d.attendance
              ? (["present", "late", "absent", "notIn", "onLeave"] as const).map((k) => (
                  <Card key={k}>
                    <CardHeader>
                      <CardTitle>
                        <h2>{t(`today.${k}`)}</h2>
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-display font-semibold tabular">{f.number(d.attendance![k])}</p>
                    </CardContent>
                  </Card>
                ))
              : null}
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>{t("pendingApprovals")}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1">
                <p className="text-display font-semibold tabular">{f.number(d.pendingApprovals)}</p>
                <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/approvals`}>
                  {t("openApprovals")}
                </Link>
              </CardContent>
            </Card>
          </div>
          {d.attendance && usable(ctx, "team.attendance.view") ? (
            <div>
              <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/attendance`}>
                {t("openAttendance")}
              </Link>
            </div>
          ) : null}
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title={t("onLeaveToday")}>
              {d.onLeaveToday.length === 0 ? (
                <p className="text-muted-foreground">{t("none")}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {d.onLeaveToday.map((p) => (
                    <li key={p.employeeId}>
                      {person(p)} · {ar ? p.typeAr : p.typeEn}
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title={t("upcomingLeave")}>
              {d.upcomingLeave.length === 0 ? (
                <p className="text-muted-foreground">{t("none")}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {d.upcomingLeave.map((p, i) => (
                    <li key={i}>
                      {person(p)} · {ar ? p.typeAr : p.typeEn} · <Day value={p.startDate} /> – <Day value={p.endDate} />
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title={t("probation")}>
              {d.probationEndings.length === 0 ? (
                <p className="text-muted-foreground">{t("none")}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {d.probationEndings.map((p, i) => (
                    <li key={i}>
                      {person(p)} · <Day value={p.endDate} />
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title={t("documents")}>
              {d.documentExpiries.length === 0 ? (
                <p className="text-muted-foreground">{t("none")}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {d.documentExpiries.map((p, i) => (
                    <li key={i}>
                      {person(p)} · {ar ? p.categoryAr : p.categoryEn} · {p.title} ·{" "}
                      <span className={p.expiryDate < d.today ? "text-danger" : undefined}>
                        <Day value={p.expiryDate} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        </>
      )}
    </>
  );
}
