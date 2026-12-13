import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, View } from "react-native";
import { Badge, Button, Card, Empty, ErrorText, Field, Loading, Screen, Section, Txt } from "../../../components/ui";
import { formatDate, formatNumber, localName } from "../../../lib/format";
import { useApp } from "../../../lib/session";
import type { LeaveBalance, LeaveRequest } from "../../../lib/types";
import { useTenantAction, useTenantApi } from "../../../lib/use-api";

/** Leave (MODULES I): balances, my requests (withdraw or ask to cancel), new request. */
export default function Leave() {
  const { t } = useTranslation();
  const router = useRouter();
  const app = useApp();
  const balances = useTenantApi<LeaveBalance[]>("/leave/balances");
  const requests = useTenantApi<LeaveRequest[]>("/leave/requests");
  const action = useTenantAction();
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const unit = (u: LeaveBalance["unit"]) => t(u === "hour" ? "leave.units.hours" : "leave.units.days");

  const withdraw = (r: LeaveRequest) =>
    Alert.alert(t("mobile.leave.withdrawTitle"), t("mobile.leave.withdrawBody"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("mobile.leave.withdraw"),
        style: "destructive",
        onPress: async () => {
          await action.run(`/leave/requests/${r.id}/cancel`, "POST", {});
          void requests.reload();
        },
      },
    ]);

  const askCancel = async (r: LeaveRequest) => {
    const done = await action.run(`/leave/requests/${r.id}/cancel`, "POST", { reason });
    if (done) {
      setCancelling(null);
      setReason("");
      void requests.reload();
    }
  };

  if (balances.loading) return <Loading />;

  return (
    <Screen
      refreshing={balances.refreshing}
      onRefresh={() => {
        void balances.reload();
        void requests.reload();
      }}
    >
      <ErrorText error={balances.error} />
      {app.can.leaveRequest ? (
        <Button label={t("mobile.leaveRequest.title")} onPress={() => router.push("/leave-request")} />
      ) : null}
      {app.can.teamLeave ? (
        <Button variant="secondary" label={t("mobile.teamLeave.title")} onPress={() => router.push("/team-leave")} />
      ) : null}

      <Section title={t("mobile.leave.balances")}>
        {(balances.data ?? []).map((b) => (
          <Card key={b.leaveTypeId}>
            <Txt variant="label">{localName(b.nameAr, b.nameEn)}</Txt>
            {b.usesBalance ? (
              <>
                <Txt variant="title">
                  {formatNumber(b.available, 0)} <Txt variant="muted">{unit(b.unit)}</Txt>
                </Txt>
                <Txt variant="muted">
                  {t("mobile.leave.availableDetail", {
                    balance: formatNumber(b.balance),
                    pending: formatNumber(b.pending),
                  })}
                </Txt>
              </>
            ) : (
              <Txt variant="muted">{t("mobile.leave.taken", { amount: formatNumber(b.taken) })}</Txt>
            )}
          </Card>
        ))}
      </Section>

      <Section title={t("mobile.leave.requests")}>
        <ErrorText error={requests.error ?? action.error} />
        {(requests.data ?? []).length === 0 ? (
          <Empty title={t("mobile.leave.noRequests")} />
        ) : (
          (requests.data ?? []).map((r) => (
            <Card key={r.id}>
              <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                <Txt variant="label" style={{ flex: 1 }}>
                  {localName(r.typeNameAr, r.typeNameEn)}
                </Txt>
                <Badge
                  status={r.cancellationPending ? "pending" : r.status}
                  label={
                    r.cancellationPending ? t("mobile.leave.cancellationPending") : t(`leave.statuses.${r.status}`)
                  }
                />
              </View>
              <Txt variant="muted">
                {formatDate(r.startDate)} – {formatDate(r.endDate)} · {formatNumber(r.amount)} {unit(r.unit)}
              </Txt>
              {r.status === "pending" ? (
                <Button
                  variant="secondary"
                  label={t("mobile.leave.withdraw")}
                  onPress={() => withdraw(r)}
                  disabled={action.busy}
                />
              ) : null}
              {r.status === "approved" && !r.cancellationPending ? (
                cancelling === r.id ? (
                  <>
                    <Field label={t("mobile.leave.cancelReason")} value={reason} onChangeText={setReason} multiline />
                    <Button
                      variant="danger"
                      label={t("mobile.leave.requestCancel")}
                      onPress={() => void askCancel(r)}
                      busy={action.busy}
                      disabled={reason.trim().length < 3}
                    />
                  </>
                ) : (
                  <Button
                    variant="secondary"
                    label={t("mobile.leave.requestCancel")}
                    onPress={() => setCancelling(r.id)}
                  />
                )
              ) : null}
            </Card>
          ))
        )}
      </Section>
    </Screen>
  );
}
