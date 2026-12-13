import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  Card,
  ErrorText,
  Field,
  Loading,
  Notice,
  Screen,
  Section,
  Txt,
  useFieldError,
} from "../../../components/ui";
import { formatDate, formatNumber } from "../../../lib/format";
import { useSession } from "../../../lib/session";
import type { Instance } from "../../../lib/types";
import { useTenantAction, useTenantApi } from "../../../lib/use-api";

type Decision = "approve" | "reject" | "request-changes";
const DONE: Record<Decision, string> = {
  approve: "approvals.decide.done.approved",
  reject: "approvals.decide.done.rejected",
  "request-changes": "approvals.decide.done.changes_requested",
};

/** One request and its history; approve, reject or send back (a comment is needed for the last two). */
export default function ApprovalDetail() {
  const { t } = useTranslation();
  const router = useRouter();
  const { refreshContext } = useSession();
  const { instanceId } = useLocalSearchParams<{ instanceId: string }>();
  const { data, error, loading, reload } = useTenantApi<Instance>(`/approvals/instances/${instanceId}`);
  const action = useTenantAction();
  const fieldError = useFieldError(action.error);
  const [comment, setComment] = useState("");
  const [done, setDone] = useState<Decision | null>(null);
  const [pending, setPending] = useState<Decision | null>(null);

  const decide = async (decision: Decision) => {
    if (!data?.myOpenTaskId) return;
    setPending(decision);
    const res = await action.run(`/approvals/${data.myOpenTaskId}/${decision}`, "POST", {
      comment: comment.trim() || undefined,
    });
    setPending(null);
    if (res) {
      setDone(decision);
      void refreshContext().catch(() => undefined);
      void reload();
    }
  };

  if (loading) return <Loading />;
  if (!data)
    return (
      <Screen>
        <ErrorText error={error} />
      </Screen>
    );

  const detailValue = (d: Instance["details"][number]) =>
    d.value === null ? "—" : d.kind === "date" ? formatDate(d.value) : d.kind === "key" ? t(d.value) : d.value;

  return (
    <Screen>
      <Card>
        <Txt variant="heading">
          {t(`workflow.subjects.${data.subjectType}`, { defaultValue: t("workflow.subjects.unknown") })}
        </Txt>
        <Txt variant="muted">{t("approvals.requestedBy", { name: data.requesterName })}</Txt>
        <Badge status={data.status} label={t(`workflow.statuses.${data.status}`)} />
      </Card>
      <Section title={t("approvals.details")}>
        <Card>
          {data.details.map((d) => (
            <Txt key={d.label}>
              <Txt variant="muted">{t(d.label)}: </Txt>
              {detailValue(d)}
            </Txt>
          ))}
          <Txt>
            <Txt variant="muted">{t("approvals.submitted")}: </Txt>
            {formatDate(data.createdAt)}
          </Txt>
          {data.stepCount > 0 ? (
            <Txt>
              <Txt variant="muted">{t("approvals.step")}: </Txt>
              {t("approvals.stepOf", {
                current: formatNumber(Math.min(data.currentStep + 1, data.stepCount)),
                total: formatNumber(data.stepCount),
              })}
            </Txt>
          ) : null}
        </Card>
      </Section>
      {done ? <Notice tone="success">{t(DONE[done])}</Notice> : null}
      {data.myOpenTaskId && !done ? (
        <Section title={t("approvals.yourDecision")}>
          <Field
            label={t("approvals.decide.comment")}
            hint={t("approvals.decide.commentHint")}
            value={comment}
            onChangeText={setComment}
            multiline
            error={fieldError("comment")}
          />
          <ErrorText error={action.error} />
          <Button
            label={pending === "approve" ? t("approvals.decide.approving") : t("approvals.decide.approve")}
            onPress={() => void decide("approve")}
            busy={pending === "approve"}
            disabled={action.busy}
          />
          <Button
            variant="secondary"
            label={pending === "request-changes" ? t("approvals.decide.sending") : t("approvals.decide.requestChanges")}
            onPress={() => void decide("request-changes")}
            busy={pending === "request-changes"}
            disabled={action.busy || !comment.trim()}
          />
          <Button
            variant="danger"
            label={pending === "reject" ? t("approvals.decide.rejecting") : t("approvals.decide.reject")}
            onPress={() => void decide("reject")}
            busy={pending === "reject"}
            disabled={action.busy || !comment.trim()}
          />
        </Section>
      ) : null}
      <Section title={t("approvals.timeline")}>
        {data.timeline.map((e) => (
          <Card key={e.id}>
            <Txt>{t(`workflow.actions.${e.action}`, { name: e.actorName ?? "—" })}</Txt>
            <Txt variant="muted">{formatDate(e.at)}</Txt>
            {e.comment ? <Txt>{e.comment}</Txt> : null}
          </Card>
        ))}
      </Section>
      {done ? <Button variant="secondary" label={t("approvals.back")} onPress={() => router.back()} /> : null}
    </Screen>
  );
}
