import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { usable } from "@/server/context";
import { myAnnouncements } from "@/server/dal/engagement/announcements";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { AcknowledgeButton } from "./announcement-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("announcements"))("title") };
}

/** Announcements meant for the member while they are live (MODULES M). */
export default async function AnnouncementsPage({ params }: PageProps<"/[tenantSlug]/announcements">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!ctx.access.enabledModules.has("engagement")) notFound();
  const items = await pageRead(myAnnouncements(appDb(), ctx));
  const t = await getTranslations("announcements");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          usable(ctx, "announcement.manage") ? (
            <Button asChild variant="outline">
              <Link href={`/${slug}/announcements/manage`}>{t("manage")}</Link>
            </Button>
          ) : null
        }
      />
      {items.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <ul className="flex flex-col gap-4">
          {items.map((a) => (
            <li key={a.id}>
              <Card>
                <CardHeader>
                  <CardTitle>
                    <h2 dir={ar ? "rtl" : "ltr"}>{ar ? a.titleAr : a.titleEn}</h2>
                  </CardTitle>
                  <CardDescription>
                    <DateTime value={a.publishAt} />
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <p className="whitespace-pre-wrap">{ar ? a.bodyAr : a.bodyEn}</p>
                  {a.requiresAck ? (
                    a.acked ? (
                      <div>
                        <Badge variant="success">{t("acknowledged")}</Badge>
                      </div>
                    ) : (
                      <div>
                        <AcknowledgeButton slug={slug} announcementId={a.id} />
                      </div>
                    )
                  ) : null}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
