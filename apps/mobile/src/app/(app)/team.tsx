import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Button, Card, Empty, ErrorText, Loading, Row, Screen, Section, Txt } from "../../components/ui";
import { formatDate, formatNumber, localName } from "../../lib/format";
import type { Team } from "../../lib/types";
import { useTenantApi } from "../../lib/use-api";

/** My team today (MODULES N): the reporting line only. */
export default function TeamScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { data, error, loading, refreshing, reload } = useTenantApi<Team>("/team/today");
  if (loading) return <Loading />;
  if (!data)
    return (
      <Screen>
        <ErrorText error={error} />
      </Screen>
    );
  if (data.size === 0) return <Empty title={t("team.empty")} body={t("team.emptyBody")} />;
  const counts = data.attendance;
  return (
    <Screen refreshing={refreshing} onRefresh={() => void reload()}>
      <Txt variant="muted">{t("team.description", { count: data.size })}</Txt>
      {counts ? (
        <Card>
          {(["present", "late", "absent", "notIn", "onLeave"] as const).map((k) => (
            <Txt key={k}>
              <Txt variant="muted">{t(`team.today.${k}`)}: </Txt>
              {formatNumber(counts[k])}
            </Txt>
          ))}
        </Card>
      ) : null}
      {data.pendingApprovals > 0 ? (
        <Button
          label={`${t("team.pendingApprovals")}: ${formatNumber(data.pendingApprovals)}`}
          onPress={() => router.push("/approvals")}
        />
      ) : null}
      <Section title={t("team.onLeaveToday")}>
        {data.onLeaveToday.length === 0 ? (
          <Txt variant="muted">{t("team.none")}</Txt>
        ) : (
          data.onLeaveToday.map((p) => (
            <Row key={p.employeeId} title={localName(p.nameAr, p.nameEn)} subtitle={localName(p.typeAr, p.typeEn)} />
          ))
        )}
      </Section>
      <Section title={t("team.upcomingLeave")}>
        {data.upcomingLeave.length === 0 ? (
          <Txt variant="muted">{t("team.none")}</Txt>
        ) : (
          data.upcomingLeave.map((p) => (
            <Row
              key={`${p.employeeId}-${p.startDate}`}
              title={localName(p.nameAr, p.nameEn)}
              subtitle={`${localName(p.typeAr, p.typeEn)} · ${formatDate(p.startDate)} – ${formatDate(p.endDate)}`}
            />
          ))
        )}
      </Section>
    </Screen>
  );
}
