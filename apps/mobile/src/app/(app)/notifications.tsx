import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Empty, ErrorText, Loading, Row, Screen } from "../../components/ui";
import { api } from "../../lib/api";
import { formatDate, formatTime } from "../../lib/format";
import { routeForLink } from "../../lib/push";
import { useApp, useSession } from "../../lib/session";
import type { NotificationItem, Notifications } from "../../lib/types";
import { useTenantAction, useTenantApi } from "../../lib/use-api";

/** The in-app inbox (MODULES P), the same messages as email and push. */
export default function NotificationsScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const app = useApp();
  const { refreshContext } = useSession();
  const first = useTenantApi<Notifications>("/notifications?page=1");
  const [more, setMore] = useState<NotificationItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState<boolean | null>(null);
  const [moreError, setMoreError] = useState<unknown>(null);
  const action = useTenantAction();

  const items = [...(first.data?.items ?? []), ...more];
  const canLoadMore = hasMore ?? first.data?.hasMore ?? false;

  const text = (n: NotificationItem) => {
    const subjectType = typeof n.params.subjectType === "string" ? n.params.subjectType : null;
    const subject = subjectType
      ? t(`workflow.subjects.${subjectType}`, { defaultValue: t("workflow.subjects.unknown") })
      : "";
    const key = `notifications.events.${n.eventCode}`;
    return i18n.exists(key) ? t(key, { ...n.params, subject }) : t("notifications.events.generic");
  };

  const open = async (n: NotificationItem) => {
    if (!n.readAt) {
      await action.run("/notifications/read", "POST", { ids: [n.id] });
      void refreshContext().catch(() => undefined);
    }
    if (n.linkPath) router.push(routeForLink(`https://x/${app.slug}${n.linkPath}`).path as never);
  };

  const loadMore = async () => {
    setMoreError(null);
    try {
      const next = await api<Notifications>(`/notifications?page=${page + 1}`, { tenant: app.slug });
      setMore((m) => [...m, ...next.items]);
      setPage(page + 1);
      setHasMore(next.hasMore);
    } catch (e) {
      setMoreError(e);
    }
  };

  const readAll = async () => {
    if (await action.run("/notifications/read", "POST", { all: true })) {
      setMore([]);
      setPage(1);
      setHasMore(null);
      void first.reload();
      void refreshContext().catch(() => undefined);
    }
  };

  if (first.loading) return <Loading />;
  return (
    <Screen
      refreshing={first.refreshing}
      onRefresh={() => {
        setMore([]);
        setPage(1);
        setHasMore(null);
        void first.reload();
      }}
    >
      <ErrorText error={first.error ?? moreError ?? action.error} />
      {items.some((n) => !n.readAt) ? (
        <Button
          variant="secondary"
          label={t("notifications.markAllRead")}
          onPress={() => void readAll()}
          busy={action.busy}
        />
      ) : null}
      {items.length === 0 ? (
        <Empty title={t("notifications.empty")} />
      ) : (
        items.map((n) => (
          <Row
            key={n.id}
            title={text(n)}
            subtitle={`${formatDate(n.createdAt)} ${formatTime(n.createdAt)}${n.readAt ? "" : ` · ${t("notifications.unread")}`}`}
            onPress={() => void open(n)}
          />
        ))
      )}
      {canLoadMore ? <Button variant="secondary" label={t("common.next")} onPress={() => void loadMore()} /> : null}
    </Screen>
  );
}
