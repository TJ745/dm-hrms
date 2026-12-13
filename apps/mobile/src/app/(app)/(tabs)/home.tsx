import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Badge, Button, Card, ErrorText, Loading, Notice, Row, Screen, Section, Txt } from "../../../components/ui";
import { formatDate, formatNumber, formatTime, localName } from "../../../lib/format";
import { useApp, useSession } from "../../../lib/session";
import type { Dashboard } from "../../../lib/types";
import { useTenantApi } from "../../../lib/use-api";

/** Home (MODULES N): today's attendance, what's waiting, and shortcuts. */
export default function Home() {
  const { t } = useTranslation();
  const router = useRouter();
  const { me, refreshContext } = useSession();
  const app = useApp();
  const { data, error, loading, refreshing, reload } = useTenantApi<Dashboard>(app.employeeId ? "/dashboard" : null);

  const refresh = () => {
    void reload();
    void refreshContext().catch(() => undefined);
  };

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Txt variant="title">{t("home.greeting", { name: me?.user.name ?? "" })}</Txt>
      <Txt variant="muted">{t("home.description", { workspace: app.tenant.name })}</Txt>

      {!app.employeeId ? (
        <Notice tone="info">
          {t("me.notLinked")}. {t("me.notLinkedBody")}
        </Notice>
      ) : loading ? (
        <Loading />
      ) : (
        <>
          <ErrorText error={error} />
          {app.modules.includes("attendance") && (app.can.punch || app.can.attendance) ? (
            <Card onPress={() => router.push("/attendance")}>
              <Txt variant="heading">{t("home.my.attendanceTitle")}</Txt>
              {data?.attendance ? (
                <>
                  <Badge status={data.attendance.status} label={t(`attendance.status.${data.attendance.status}`)} />
                  {data.attendance.firstIn ? (
                    <Txt>
                      {t("home.my.firstIn")} {formatTime(data.attendance.firstIn)}
                    </Txt>
                  ) : null}
                  {data.attendance.lateMinutes > 0 ? (
                    <Txt variant="muted">{t("home.my.late", { minutes: data.attendance.lateMinutes })}</Txt>
                  ) : null}
                </>
              ) : (
                <Txt variant="muted">{t("me.attendance.noPunchesToday")}</Txt>
              )}
              {app.can.punch ? (
                <Button label={t("mobile.home.punch")} onPress={() => router.push("/attendance")} />
              ) : null}
            </Card>
          ) : null}
          {data ? (
            <Row
              title={t("home.my.requestsTitle")}
              subtitle={t("home.my.requestsPending", { count: data.pendingRequests })}
              onPress={() => router.push("/more")}
            />
          ) : null}
          {data && data.expiringDocuments.length > 0 ? (
            <Section title={t("mobile.home.expiring")}>
              {data.expiringDocuments.map((d) => (
                <Row
                  key={d.id}
                  title={d.title}
                  subtitle={`${localName(d.categoryAr, d.categoryEn)} · ${formatDate(d.expiryDate)}`}
                  onPress={() => router.push("/documents")}
                />
              ))}
            </Section>
          ) : null}
        </>
      )}

      {app.can.approvals ? (
        <Row
          title={t("home.approvalsTitle")}
          subtitle={app.openTasks > 0 ? t("home.approvalsWaiting", { count: app.openTasks }) : t("home.approvalsNone")}
          onPress={() => router.push("/approvals")}
          end={app.openTasks > 0 ? <Badge status="pending" label={formatNumber(app.openTasks)} /> : null}
        />
      ) : null}
      <Row
        title={t("home.notificationsTitle")}
        subtitle={app.unread > 0 ? t("home.notificationsUnread", { count: app.unread }) : t("home.notificationsNone")}
        onPress={() => router.push("/notifications")}
        end={app.unread > 0 ? <Badge status="requested" label={formatNumber(app.unread)} /> : null}
      />
      {app.modules.includes("engagement") ? (
        <Row title={t("nav.announcements")} onPress={() => router.push("/announcements")} />
      ) : null}
    </Screen>
  );
}
