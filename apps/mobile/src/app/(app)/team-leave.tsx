import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Badge, Button, Empty, ErrorText, Loading, Row, Screen, Txt } from "../../components/ui";
import { formatDate, localName, todayIso } from "../../lib/format";
import type { CalendarEntry } from "../../lib/types";
import { useTenantApi } from "../../lib/use-api";

function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

/** Who is away (MODULES I calendar): the people the member may see, by month. */
export default function TeamLeave() {
  const { t } = useTranslation();
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const { data, error, loading, refreshing, reload } = useTenantApi<{ entries: CalendarEntry[] }>(
    `/leave/calendar?month=${month}`,
  );
  return (
    <Screen refreshing={refreshing} onRefresh={() => void reload()}>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <View style={{ flex: 1 }}>
          <Button
            variant="secondary"
            label={t("attendance.previousMonth")}
            onPress={() => setMonth((m) => shiftMonth(m, -1))}
          />
        </View>
        <Txt variant="heading">{month}</Txt>
        <View style={{ flex: 1 }}>
          <Button
            variant="secondary"
            label={t("attendance.nextMonth")}
            onPress={() => setMonth((m) => shiftMonth(m, 1))}
          />
        </View>
      </View>
      <ErrorText error={error} />
      {loading ? (
        <Loading />
      ) : (data?.entries ?? []).length === 0 ? (
        <Empty title={t("team.none")} />
      ) : (
        (data?.entries ?? []).map((e) => (
          <Row
            key={e.requestId}
            title={localName(e.nameAr, e.nameEn)}
            subtitle={`${localName(e.typeNameAr, e.typeNameEn)} · ${formatDate(e.startDate)} – ${formatDate(e.endDate)}`}
            end={<Badge status={e.status} label={t(`leave.statuses.${e.status}`)} />}
          />
        ))
      )}
    </Screen>
  );
}
