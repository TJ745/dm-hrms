import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Attachment } from "../../components/attachment";
import {
  Button,
  Choice,
  Empty,
  ErrorText,
  Field,
  Loading,
  Notice,
  Screen,
  Toggle,
  useFieldError,
} from "../../components/ui";
import { type Picked, uploadAttachment } from "../../lib/attach";
import { formatNumber, localName, todayIso } from "../../lib/format";
import { useApp } from "../../lib/session";
import type { LeaveType } from "../../lib/types";
import { useTenantAction, useTenantApi } from "../../lib/use-api";

/** Ask for leave (MODULES I): the server counts the days and checks the balance and the rules. */
export default function LeaveRequestScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const app = useApp();
  const types = useTenantApi<LeaveType[]>("/leave/types");
  const [typeId, setTypeId] = useState<string | null>(null);
  const [startDate, setStartDate] = useState(todayIso());
  const [endDate, setEndDate] = useState(todayIso());
  const [startHalf, setStartHalf] = useState(false);
  const [endHalf, setEndHalf] = useState(false);
  const [hours, setHours] = useState("");
  const [reason, setReason] = useState("");
  const [contact, setContact] = useState("");
  const [file, setFile] = useState<Picked | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const action = useTenantAction();
  const fieldError = useFieldError(action.error);
  const [done, setDone] = useState<{ status: string; amount: number } | null>(null);

  const type = types.data?.find((x) => x.id === typeId) ?? null;
  const hourly = type?.unit === "hour";

  const submit = async () => {
    if (!type) return;
    setUploadError(null);
    let attachmentFileId: string | undefined;
    if (file) {
      setUploading(true);
      try {
        attachmentFileId = await uploadAttachment(app.slug, "/leave/uploads", file);
      } catch (e) {
        setUploadError(e);
        return;
      } finally {
        setUploading(false);
      }
    }
    const res = await action.run<{ status: string; amount: number }>("/leave/requests", "POST", {
      leaveTypeId: type.id,
      startDate,
      endDate: hourly ? startDate : endDate,
      startHalf: !hourly && type.unit === "half_day" ? startHalf : false,
      endHalf: !hourly && type.unit === "half_day" ? endHalf : false,
      hours: hourly ? hours : undefined,
      reason: reason || undefined,
      contact: contact || undefined,
      attachmentFileId,
    });
    if (res) setDone(res.data);
  };

  if (types.loading) return <Loading />;
  if (done) {
    return (
      <Screen>
        <Notice tone="success">
          {done.status === "approved"
            ? t("leave.request.approved")
            : t("leave.request.submitted", { amount: formatNumber(done.amount) })}
        </Notice>
        <Button label={t("mobile.done")} onPress={() => router.back()} />
      </Screen>
    );
  }
  if ((types.data ?? []).length === 0) return <Empty title={t("leave.request.noTypes")} />;

  return (
    <Screen>
      <ErrorText error={types.error} />
      <Choice
        label={t("leave.request.type")}
        value={typeId}
        onChange={setTypeId}
        error={fieldError("leaveTypeId")}
        options={(types.data ?? []).map((x) => ({
          value: x.id,
          label: localName(x.nameAr, x.nameEn),
          hint: x.maxPerRequest
            ? t("leave.request.maxPerRequest", { amount: formatNumber(x.maxPerRequest) })
            : undefined,
        }))}
      />
      {type ? (
        <>
          <Field
            label={hourly ? t("leave.request.day") : t("leave.request.startDate")}
            hint={t("mobile.dateHint")}
            value={startDate}
            onChangeText={setStartDate}
            keyboardType="numbers-and-punctuation"
            error={fieldError("startDate")}
          />
          {hourly ? (
            <Field
              label={t("leave.request.hours")}
              hint={t("leave.request.hoursHint")}
              value={hours}
              onChangeText={setHours}
              keyboardType="decimal-pad"
              error={fieldError("hours")}
            />
          ) : (
            <Field
              label={t("leave.request.endDate")}
              hint={t("mobile.dateHint")}
              value={endDate}
              onChangeText={setEndDate}
              keyboardType="numbers-and-punctuation"
              error={fieldError("endDate")}
            />
          )}
          {type.unit === "half_day" ? (
            <>
              <Toggle label={t("leave.request.startHalf")} value={startHalf} onChange={setStartHalf} />
              <Toggle label={t("leave.request.endHalf")} value={endHalf} onChange={setEndHalf} />
            </>
          ) : null}
          <Field
            label={t("leave.request.reason")}
            value={reason}
            onChangeText={setReason}
            multiline
            error={fieldError("reason")}
          />
          <Field
            label={t("leave.request.contact")}
            hint={t("leave.request.contactHint")}
            value={contact}
            onChangeText={setContact}
            error={fieldError("contact")}
          />
          <Attachment file={file} onChange={setFile} required={type.requiresAttachment} />
        </>
      ) : null}
      <ErrorText error={uploadError ?? action.error} />
      <Button
        label={action.busy || uploading ? t("leave.request.sending") : t("leave.request.send")}
        onPress={() => void submit()}
        busy={action.busy || uploading}
        disabled={!type || (type.requiresAttachment && !file) || (hourly && !hours)}
      />
    </Screen>
  );
}
