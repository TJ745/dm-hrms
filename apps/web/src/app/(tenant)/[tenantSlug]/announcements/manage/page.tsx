import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { usable } from "@/server/context";
import { audienceOptions, listAnnouncements } from "@/server/dal/engagement/announcements";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CreateAnnouncementDialog } from "../announcement-forms";
import { riyadhLocal } from "../shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("announcements"))("manage") };
}

/** HR's announcements (MODULES M): scheduled, live and expired, with acknowledgements. */
export default async function ManageAnnouncementsPage({ params }: PageProps<"/[tenantSlug]/announcements/manage">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!usable(ctx, "announcement.manage")) notFound();
  const db = appDb();
  const [rows, options] = await Promise.all([pageRead(listAnnouncements(db, ctx)), pageRead(audienceOptions(db, ctx))]);
  const t = await getTranslations("announcements");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const now = ctx.now();
  const state = (a: (typeof rows)[number]) =>
    a.publishAt > now ? "scheduled" : a.expiresAt && a.expiresAt <= now ? "expired" : "live";
  const VARIANT = { scheduled: "info", live: "success", expired: "neutral" } as const;
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/announcements`}>
        {t("back")}
      </Link>
      <PageHeader
        title={t("manage")}
        description={t("manageDescription")}
        actions={<CreateAnnouncementDialog slug={slug} options={options} now={riyadhLocal(now)} />}
      />
      {rows.length === 0 ? (
        <EmptyState title={t("manageEmpty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("fields.title")}</TableHead>
                <TableHead>{t("fields.audience")}</TableHead>
                <TableHead>{t("fields.publishAt")}</TableHead>
                <TableHead>{t("fields.state")}</TableHead>
                <TableHead>{t("fields.acks")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>
                    <Link
                      className="font-medium text-primary underline-offset-4 hover:underline"
                      href={`/${slug}/announcements/manage/${a.id}`}
                    >
                      {ar ? a.titleAr : a.titleEn}
                    </Link>
                  </TableCell>
                  <TableCell>{t(`form.audiences.${a.audience.kind}`)}</TableCell>
                  <TableCell>
                    <DateTime value={a.publishAt} />
                  </TableCell>
                  <TableCell>
                    <Badge variant={VARIANT[state(a)]}>{t(`states.${state(a)}`)}</Badge>
                  </TableCell>
                  <TableCell className="tabular">{a.requiresAck ? a.ackCount : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
