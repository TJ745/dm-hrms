import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorText,
  Loading,
  Notice,
  Row,
  Screen,
  Section,
  Txt,
} from "../../../components/ui";
import { addDaysIso, formatDate, formatTime } from "../../../lib/format";
import { nextPunch, sendPunch } from "../../../lib/punch";
import { useApp } from "../../../lib/session";
import type { Correction, Day, PunchResult, PunchType, Today } from "../../../lib/types";
import { useTenantApi } from "../../../lib/use-api";

/** Attendance (MODULES G): punch with GPS or a kiosk QR, today's punches, recent days, corrections. */
export default function Attendance() {
  const { t } = useTranslation();
  const router = useRouter();
  const app = useApp();
  const today = useTenantApi<Today>("/attendance/today");
  const day = today.data?.today;
  const days = useTenantApi<Day[]>(day ? `/attendance/days?from=${addDaysIso(day, -13)}&to=${day}` : null);
  const corrections = useTenantApi<Correction[]>(app.can.correction ? "/attendance/corrections" : null);
  const [busy, setBusy] = useState<PunchType | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<PunchResult | null>(null);

  const todayRow = today.data?.days.find((d) => d.date === day) ?? null;
  const events = todayRow?.events ?? [];
  const next = nextPunch(events);
  const methods = today.data?.settings?.allowedMethods ?? ["mobile_gps", "qr_kiosk"];

  const punch = async (type: PunchType) => {
    setBusy(type);
    setError(null);
    setResult(null);
    try {
      setResult(await sendPunch(app.slug, type));
      void today.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const refresh = () => {
    void today.reload();
    void days.reload();
    void corrections.reload();
  };

  if (today.loading) return <Loading />;

  const others: PunchType[] = next === "check_out" ? ["break_start"] : next === "break_end" ? ["check_out"] : [];

  return (
    <Screen refreshing={today.refreshing} onRefresh={refresh}>
      <ErrorText error={today.error} />
      {app.can.punch ? (
        <Card>
          <Txt variant="heading">{t("me.attendance.today")}</Txt>
          {day ? <Txt variant="muted">{formatDate(day)}</Txt> : null}
          {methods.includes("mobile_gps") ? (
            <>
              <Button
                label={busy === next ? t("me.attendance.punch.sending") : t(`me.attendance.punch.types.${next}`)}
                onPress={() => void punch(next)}
                busy={busy === next}
                disabled={busy !== null}
              />
              {others.map((type) => (
                <Button
                  key={type}
                  variant="secondary"
                  label={t(`me.attendance.punch.types.${type}`)}
                  onPress={() => void punch(type)}
                  busy={busy === type}
                  disabled={busy !== null}
                />
              ))}
              <Txt variant="muted">{t("mobile.attendance.locationNote")}</Txt>
            </>
          ) : null}
          {methods.includes("qr_kiosk") ? (
            <Button
              variant={methods.includes("mobile_gps") ? "secondary" : "primary"}
              label={t("mobile.scan.open")}
              onPress={() => router.push({ pathname: "/scan", params: { type: next } })}
            />
          ) : null}
          {!methods.includes("mobile_gps") && !methods.includes("qr_kiosk") ? (
            <Notice tone="info">{t("mobile.attendance.appOff")}</Notice>
          ) : null}
          {result ? (
            <Notice tone={result.status === "recorded" && result.flagged ? "warning" : "success"}>
              {result.status === "duplicate"
                ? t("me.attendance.punch.duplicate", { time: formatTime(result.at) })
                : result.flagged
                  ? t("me.attendance.punch.flagged", { time: formatTime(result.at) })
                  : t(`me.attendance.punch.done.${result.type}`, { time: formatTime(result.at) })}
            </Notice>
          ) : null}
          <ErrorText error={error} />
        </Card>
      ) : null}

      <Section title={t("mobile.attendance.todayPunches")}>
        {events.length === 0 ? (
          <Txt variant="muted">{t("me.attendance.noPunchesToday")}</Txt>
        ) : (
          events.map((e) => (
            <Row
              key={e.id}
              title={t(`attendance.punch.${e.type}`)}
              subtitle={formatTime(e.at)}
              end={
                e.voided ? (
                  <Badge status="cancelled" label={t("mobile.attendance.voided")} />
                ) : e.outOfFence && e.review === "pending" ? (
                  <Badge status="pending" label={t("mobile.attendance.inReview")} />
                ) : null
              }
            />
          ))
        )}
      </Section>

      <Section
        title={t("me.attendance.days")}
        action={
          app.can.correction ? (
            <View>
              <Button
                variant="secondary"
                label={t("mobile.correction.open")}
                onPress={() => router.push({ pathname: "/correction", params: { date: day ?? "" } })}
              />
            </View>
          ) : null
        }
      >
        {days.loading ? null : (days.data ?? []).length === 0 ? (
          <Empty title={t("mobile.attendance.noDays")} body={t("me.attendance.daysEmptyBody")} />
        ) : (
          [...(days.data ?? [])]
            .reverse()
            .map((d) => (
              <Row
                key={d.date}
                title={formatDate(d.date)}
                subtitle={d.firstIn ? `${formatTime(d.firstIn)} – ${d.lastOut ? formatTime(d.lastOut) : "…"}` : null}
                onPress={
                  app.can.correction && !d.locked
                    ? () => router.push({ pathname: "/correction", params: { date: d.date } })
                    : undefined
                }
                end={d.status ? <Badge status={d.status} label={t(`attendance.status.${d.status}`)} /> : null}
              />
            ))
        )}
      </Section>

      {app.can.correction && (corrections.data ?? []).length > 0 ? (
        <Section title={t("mobile.correction.mine")}>
          {(corrections.data ?? []).map((c) => (
            <Row
              key={c.id}
              title={formatDate(c.workDate)}
              subtitle={c.reason}
              end={<Badge status={c.status} label={t(`leave.statuses.${c.status}`)} />}
            />
          ))}
        </Section>
      ) : null}
    </Screen>
  );
}
