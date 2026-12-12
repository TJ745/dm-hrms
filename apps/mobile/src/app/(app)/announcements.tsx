import { useTranslation } from "react-i18next";
import { Badge, Button, Card, Empty, ErrorText, Loading, Screen, Txt } from "../../components/ui";
import { formatDate, localName } from "../../lib/format";
import type { Announcement } from "../../lib/types";
import { useTenantAction, useTenantApi } from "../../lib/use-api";

/** News from HR (MODULES M); some ask to be acknowledged. */
export default function Announcements() {
  const { t } = useTranslation();
  const { data, error, loading, refreshing, reload } = useTenantApi<Announcement[]>("/announcements");
  const action = useTenantAction();
  const ack = async (id: string) => {
    if (await action.run(`/announcements/${id}/ack`, "POST")) void reload();
  };
  if (loading) return <Loading />;
  return (
    <Screen refreshing={refreshing} onRefresh={() => void reload()}>
      <ErrorText error={error ?? action.error} />
      {(data ?? []).length === 0 ? (
        <Empty title={t("announcements.empty")} />
      ) : (
        (data ?? []).map((a) => (
          <Card key={a.id}>
            <Txt variant="heading">{localName(a.titleAr, a.titleEn)}</Txt>
            <Txt variant="muted">{formatDate(a.publishAt)}</Txt>
            <Txt>{localName(a.bodyAr, a.bodyEn)}</Txt>
            {a.requiresAck ? (
              a.acked ? (
                <Badge status="approved" label={t("announcements.acknowledged")} />
              ) : (
                <Button label={t("announcements.acknowledge")} onPress={() => void ack(a.id)} busy={action.busy} />
              )
            ) : null}
          </Card>
        ))
      )}
    </Screen>
  );
}
