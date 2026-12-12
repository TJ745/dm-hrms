import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Badge, Empty, ErrorText, Loading, Row, Screen } from "../../../components/ui";
import { formatDate } from "../../../lib/format";
import { useSession } from "../../../lib/session";
import type { Task } from "../../../lib/types";
import { useTenantApi } from "../../../lib/use-api";

/** Approvals (MODULES O): tasks waiting for the member, oldest first. */
export default function Approvals() {
  const { t } = useTranslation();
  const router = useRouter();
  const { refreshContext } = useSession();
  const { data, error, loading, refreshing, reload } = useTenantApi<Task[]>("/approvals");
  if (loading) return <Loading />;
  const now = Date.now();
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={() => {
        void reload();
        void refreshContext().catch(() => undefined);
      }}
    >
      <ErrorText error={error} />
      {(data ?? []).length === 0 ? (
        <Empty title={t("approvals.allCaughtUp")} />
      ) : (
        (data ?? []).map((task) => (
          <Row
            key={task.taskId}
            title={t(`workflow.subjects.${task.subjectType}`, { defaultValue: t("workflow.subjects.unknown") })}
            subtitle={`${t("approvals.from", { name: task.requesterName })} · ${formatDate(task.createdAt)}`}
            onPress={() => router.push({ pathname: "/approval/[instanceId]", params: { instanceId: task.instanceId } })}
            end={
              task.dueAt && new Date(task.dueAt).getTime() < now ? (
                <Badge status="rejected" label={t("mobile.approvals.overdue")} />
              ) : null
            }
          />
        ))
      )}
    </Screen>
  );
}
