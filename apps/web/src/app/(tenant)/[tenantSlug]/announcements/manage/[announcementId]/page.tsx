import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { PageHeader } from "@/components/page-header";
import { audienceOptions, getAnnouncement } from "@/server/dal/engagement/announcements";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { Section } from "../../../employees/record-sections";
import { DeleteAnnouncementButton, EditAnnouncementDialog } from "../../announcement-forms";
import { defaultsOf, riyadhLocal } from "../../shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("announcements"))("manage") };
}

/** One announcement for HR: its text, audience, times and who acknowledged it. */
export default async function AnnouncementPage({
  params,
}: PageProps<"/[tenantSlug]/announcements/manage/[announcementId]">) {
  const { tenantSlug, announcementId } = await params;
  if (!uuid.safeParse(announcementId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const db = appDb();
  const [a, options] = await Promise.all([
    pageRead(getAnnouncement(db, ctx, announcementId)),
    pageRead(audienceOptions(db, ctx)),
  ]);
  const t = await getTranslations("announcements");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const back = `/${slug}/announcements/manage`;
  const names = new Map(
    [...options.companies, ...options.branches, ...options.departments, ...options.roles].map((o) => [
      o.id,
      ar ? o.nameAr : o.nameEn,
    ]),
  );
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={back}>
        {t("backManage")}
      </Link>
      <PageHeader
        title={ar ? a.titleAr : a.titleEn}
        actions={
          <div className="flex flex-wrap gap-2">
            <EditAnnouncementDialog
              slug={slug}
              options={options}
              announcement={defaultsOf(a)}
              now={riyadhLocal(ctx.now())}
            />
            <DeleteAnnouncementButton slug={slug} announcementId={a.id} back={back} />
          </div>
        }
      />
      <Section title={t("detail.details")}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          <dt className="text-muted-foreground">{t("fields.audience")}</dt>
          <dd>
            {t(`form.audiences.${a.audience.kind}`)}
            {a.audience.kind !== "tenant" ? `: ${a.audience.ids.map((id) => names.get(id) ?? "—").join("، ")}` : null}
          </dd>
          <dt className="text-muted-foreground">{t("fields.publishAt")}</dt>
          <dd>
            <DateTime value={a.publishAt} />
          </dd>
          <dt className="text-muted-foreground">{t("fields.expiresAt")}</dt>
          <dd>{a.expiresAt ? <DateTime value={a.expiresAt} /> : "—"}</dd>
          <dt className="text-muted-foreground">{t("fields.notified")}</dt>
          <dd>{a.notifiedAt ? <DateTime value={a.notifiedAt} /> : t("detail.notYet")}</dd>
        </dl>
      </Section>
      <Section title={t("detail.text")}>
        <div className="grid gap-4 lg:grid-cols-2">
          <div dir="rtl" lang="ar" className="flex flex-col gap-2">
            <h3 className="font-semibold">{a.titleAr}</h3>
            <p className="whitespace-pre-wrap">{a.bodyAr}</p>
          </div>
          <div dir="ltr" lang="en" className="flex flex-col gap-2">
            <h3 className="font-semibold">{a.titleEn}</h3>
            <p className="whitespace-pre-wrap">{a.bodyEn}</p>
          </div>
        </div>
      </Section>
      {a.requiresAck ? (
        <Section title={t("detail.acks", { count: a.ackCount })}>
          {a.acks.length === 0 ? (
            <p className="text-muted-foreground">{t("detail.noAcks")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {a.acks.map((k, i) => (
                <li key={i}>
                  {k.name} · <DateTime value={k.ackedAt} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}
    </>
  );
}
