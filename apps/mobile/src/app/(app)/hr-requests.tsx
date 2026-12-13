import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Badge, Button, Card, Empty, ErrorText, Loading, Screen, Txt } from "../../components/ui";
import { formatDate, localName } from "../../lib/format";
import { useApp } from "../../lib/session";
import type { HrRequest } from "../../lib/types";
import { useTenantAction, useTenantApi } from "../../lib/use-api";

/** My HR requests (MODULES M, D66): status, and withdraw while it waits. */
export default function HrRequests() {
  const { t } = useTranslation();
  const router = useRouter();
  const app = useApp();
  const { data, error, loading, refreshing, reload } = useTenantApi<HrRequest[]>("/hr-requests");
  const action = useTenantAction();

  const withdraw = async (id: string) => {
    await action.run(`/hr-requests/${id}/withdraw`, "POST");
    void reload();
  };

  if (loading) return <Loading />;
  return (
    <Screen refreshing={refreshing} onRefresh={() => void reload()}>
      {app.can.hrRequests ? (
        <Button label={t("hrRequests.submit.button")} onPress={() => router.push("/hr-request-new")} />
      ) : null}
      <ErrorText error={error ?? action.error} />
      {(data ?? []).length === 0 ? (
        <Empty title={t("mobile.hrRequest.none")} />
      ) : (
        (data ?? []).map((r) => (
          <Card key={r.id}>
            <Txt variant="label">{localName(r.typeNameAr, r.typeNameEn)}</Txt>
            <Txt variant="muted">{formatDate(r.createdAt)}</Txt>
            <Badge status={r.status} label={t(`hrRequests.statuses.${r.status}`)} />
            {r.status === "pending" ? (
              <Button
                variant="secondary"
                label={t("mobile.leave.withdraw")}
                onPress={() => void withdraw(r.id)}
                disabled={action.busy}
              />
            ) : null}
          </Card>
        ))
      )}
    </Screen>
  );
}
