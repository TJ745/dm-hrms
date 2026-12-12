import { Button } from "@dmhr/ui/components/button";
import { cn } from "@dmhr/ui/lib/utils";
import { pageInput } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { listNotifications } from "@/server/dal/notifications";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { subjectLabel } from "../approvals/subject";
import { markAllReadAction, openNotificationAction } from "./actions";
import { MarkAllRead } from "./mark-all-read";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("notifications"))("title") };
}

/** In-app notifications (D15). Stored as keys and parameters, rendered in the reader's language. */
export default async function NotificationsPage({ params, searchParams }: PageProps<"/[tenantSlug]/notifications">) {
  const { tenantSlug } = await params;
  const page = pageInput.parse((await searchParams).page);
  const ctx = await getTenantContext(tenantSlug);
  const { items, hasMore } = await pageRead(listNotifications(appDb(), ctx, { page }));
  const t = await getTranslations("notifications");
  const tw = await getTranslations("workflow");
  const slug = ctx.tenantSlug;

  const render = (eventCode: string, params: Record<string, string | number>) => {
    const values = {
      ...params,
      subject: typeof params.subjectType === "string" ? subjectLabel(tw, params.subjectType) : "",
    };
    const key = `events.${eventCode}`;
    return t.has(key) ? t(key, values) : t("events.generic");
  };

  return (
    <>
      <PageHeader
        title={t("title")}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <Link
              className="text-primary underline-offset-4 hover:underline"
              href={`/${slug}/notifications/preferences`}
            >
              {t("preferencesLink")}
            </Link>
            {items.some((n) => !n.readAt) ? <MarkAllRead action={markAllReadAction.bind(null, slug)} /> : null}
          </div>
        }
      />
      {items.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {items.map((n) => (
            <li key={n.id}>
              <form action={openNotificationAction.bind(null, slug, n.id)}>
                <Button
                  type="submit"
                  variant="ghost"
                  className={cn(
                    "h-auto w-full justify-start gap-3 rounded-none px-4 py-3 text-start font-normal whitespace-normal text-foreground",
                    !n.readAt && "bg-accent/60",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "mt-1.5 size-2 shrink-0 self-start rounded-full",
                      n.readAt ? "bg-transparent" : "bg-primary",
                    )}
                  />
                  <span className="flex flex-1 flex-col gap-0.5">
                    <span className={n.readAt ? "" : "font-medium"}>{render(n.eventCode, n.params)}</span>
                    <span className="text-caption text-muted-foreground">
                      <DateTime value={n.createdAt} />
                      {n.readAt ? null : <span className="sr-only"> · {t("unread")}</span>}
                    </span>
                  </span>
                </Button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} hasMore={hasMore} href={(p) => `/${slug}/notifications?page=${p}`} />
    </>
  );
}
