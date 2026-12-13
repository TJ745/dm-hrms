import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Attachment } from "../../components/attachment";
import {
  Button,
  Card,
  Choice,
  ErrorText,
  Field,
  Notice,
  Screen,
  Toggle,
  Txt,
  useFieldError,
} from "../../components/ui";
import type { Picked } from "../../lib/attach";
import { uploadAttachment } from "../../lib/attach";
import { todayIso } from "../../lib/format";
import { useApp } from "../../lib/session";
import type { PunchType } from "../../lib/types";
import { useTenantAction } from "../../lib/use-api";

type Event = { type: PunchType; time: string; nextDay: boolean };
const TYPES: PunchType[] = ["check_in", "check_out", "break_start", "break_end"];

/** A correction request (MODULES G): the day's punches as they should be, a reason and a file. */
export default function CorrectionScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const app = useApp();
  const params = useLocalSearchParams<{ date?: string }>();
  const [workDate, setWorkDate] = useState(params.date || todayIso());
  const [events, setEvents] = useState<Event[]>([
    { type: "check_in", time: "", nextDay: false },
    { type: "check_out", time: "", nextDay: false },
  ]);
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<Picked | null>(null);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const [uploading, setUploading] = useState(false);
  const action = useTenantAction();
  const fieldError = useFieldError(action.error);
  const [done, setDone] = useState<string | null>(null);

  const update = (i: number, patch: Partial<Event>) =>
    setEvents((list) => list.map((e, j) => (j === i ? { ...e, ...patch } : e)));

  const submit = async () => {
    setUploadError(null);
    let attachmentFileId: string | undefined;
    if (file) {
      setUploading(true);
      try {
        attachmentFileId = await uploadAttachment(app.slug, "/attendance/corrections/uploads", file);
      } catch (e) {
        setUploadError(e);
        return;
      } finally {
        setUploading(false);
      }
    }
    const res = await action.run<{ status: string }>("/attendance/corrections", "POST", {
      workDate,
      events,
      reason,
      attachmentFileId,
    });
    if (res) setDone(res.data.status);
  };

  if (done) {
    return (
      <Screen>
        <Notice tone="success">{t(done === "applied" ? "mobile.correction.applied" : "mobile.correction.sent")}</Notice>
        <Button label={t("mobile.done")} onPress={() => router.back()} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Field
        label={t("mobile.correction.date")}
        hint={t("mobile.dateHint")}
        value={workDate}
        onChangeText={setWorkDate}
        keyboardType="numbers-and-punctuation"
        error={fieldError("workDate")}
      />
      <Txt variant="heading">{t("mobile.correction.punches")}</Txt>
      {events.map((e, i) => (
        <Card key={i}>
          <Choice
            label={t("mobile.correction.punchType")}
            value={e.type}
            onChange={(type) => update(i, { type })}
            options={TYPES.map((v) => ({ value: v, label: t(`attendance.punch.${v}`) }))}
          />
          <Field
            label={t("mobile.correction.time")}
            hint={t("mobile.timeHint")}
            value={e.time}
            onChangeText={(time) => update(i, { time })}
            keyboardType="numbers-and-punctuation"
            error={fieldError(`events.${i}.time`)}
          />
          <Toggle
            label={t("mobile.correction.nextDay")}
            value={e.nextDay}
            onChange={(nextDay) => update(i, { nextDay })}
          />
          {events.length > 1 ? (
            <Button
              variant="secondary"
              label={t("mobile.remove")}
              onPress={() => setEvents((list) => list.filter((_, j) => j !== i))}
            />
          ) : null}
        </Card>
      ))}
      {events.length < 12 ? (
        <View>
          <Button
            variant="secondary"
            label={t("mobile.correction.addPunch")}
            onPress={() => setEvents((list) => [...list, { type: "check_out", time: "", nextDay: false }])}
          />
        </View>
      ) : null}
      {fieldError("events") ? <Notice tone="danger">{fieldError("events")}</Notice> : null}
      <Field
        label={t("mobile.correction.reason")}
        value={reason}
        onChangeText={setReason}
        multiline
        error={fieldError("reason")}
      />
      <Attachment file={file} onChange={setFile} />
      <ErrorText error={uploadError ?? action.error} />
      <Button
        label={t("mobile.submit")}
        onPress={() => void submit()}
        busy={action.busy || uploading}
        disabled={!reason.trim() || events.some((e) => !e.time)}
      />
    </Screen>
  );
}
