import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { PageHeader } from "@/components/page-header";
import { plans } from "@/server/dal/platform/console";
import { getPlatformContext, platformRead } from "@/server/dal/platform/context";
import { getFormatter } from "@/server/format";
import { ArchiveButton, CreatePlanDialog, DraftButton, PublishButton } from "./plan-controls";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("platform.plans"))("title") };
}

/**
 * Plans and their versions (D36). A published version never changes: new prices, features or
 * limits go in a new version, which new subscribers get; existing subscribers keep theirs.
 */
export default async function PlansPage() {
  const ctx = await getPlatformContext();
  const list = await platformRead(() => plans(ctx));
  const t = await getTranslations("platform.plans");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} actions={<CreatePlanDialog />} />
      {list.map((p) => {
        const draft = p.versions.find((v) => v.publishedAt === null);
        return (
          <Card key={p.id}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                {ar ? p.nameAr : p.nameEn}
                <bdi className="font-mono text-caption text-muted-foreground">{p.code}</bdi>
                {p.isTrialPlan ? <Badge variant="info">{t("trialPlan")}</Badge> : null}
                {p.status === "archived" ? <Badge variant="neutral">{t("archivedBadge")}</Badge> : null}
              </CardTitle>
              <CardDescription>{p.isTrialPlan ? t("trialPlanHint") : null}</CardDescription>
              <CardAction className="flex flex-wrap gap-2">
                {draft ? (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/platform/plans/${draft.id}`}>{t("editDraft")}</Link>
                  </Button>
                ) : (
                  <DraftButton planId={p.id} label={t("newVersion")} />
                )}
                {p.isTrialPlan ? null : <ArchiveButton planId={p.id} archived={p.status === "archived"} />}
              </CardAction>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("version")}</TableHead>
                    <TableHead className="text-end">{t("monthly")}</TableHead>
                    <TableHead className="text-end">{t("annual")}</TableHead>
                    <TableHead>{t("features")}</TableHead>
                    <TableHead>{t("subscribers")}</TableHead>
                    <TableHead>{t("publishedAt")}</TableHead>
                    <TableHead>
                      <span className="sr-only">{t("actions")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {p.versions.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell>v{v.version}</TableCell>
                      <TableCell className="text-end tabular">{f.money(v.monthlyPrice)}</TableCell>
                      <TableCell className="text-end tabular">{f.money(v.annualPrice)}</TableCell>
                      <TableCell>{f.number(v.features.length)}</TableCell>
                      <TableCell className="tabular">{f.number(v.subscribers)}</TableCell>
                      <TableCell>
                        {v.publishedAt ? (
                          <DateTime value={v.publishedAt} withTime={false} />
                        ) : (
                          <Badge variant="warning">{t("draft")}</Badge>
                        )}
                      </TableCell>
                      <TableCell>{v.publishedAt ? null : <PublishButton planVersionId={v.id} />}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        );
      })}
    </>
  );
}
