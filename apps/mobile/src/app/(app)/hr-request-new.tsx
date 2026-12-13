import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Choice,
  Empty,
  ErrorText,
  Field,
  Loading,
  Notice,
  Screen,
  Txt,
  useFieldError,
} from "../../components/ui";
import { localName } from "../../lib/format";
import type { FormField, HrRequestType } from "../../lib/types";
import { useTenantAction, useTenantApi } from "../../lib/use-api";

/** A request to HR (D66): the type's own form, checked by the server against its fields. */
export default function NewHrRequest() {
  const { t } = useTranslation();
  const router = useRouter();
  const types = useTenantApi<HrRequestType[]>("/hr-requests/types");
  const [typeId, setTypeId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const action = useTenantAction();
  const fieldError = useFieldError(action.error);
  const [done, setDone] = useState<string | null>(null);

  const type = types.data?.find((x) => x.id === typeId) ?? null;
  const set = (key: string, value: string) => setAnswers((a) => ({ ...a, [key]: value }));

  const submit = async () => {
    if (!type) return;
    const res = await action.run<{ status: string }>("/hr-requests", "POST", { typeId: type.id, answers });
    if (res) setDone(res.data.status);
  };

  if (types.loading) return <Loading />;
  if (done) {
    return (
      <Screen>
        <Notice tone="success">
          {t(done === "pending" ? "hrRequests.submit.submitted" : "hrRequests.submit.approved")}
        </Notice>
        <Button label={t("mobile.done")} onPress={() => router.back()} />
      </Screen>
    );
  }
  if ((types.data ?? []).length === 0) return <Empty title={t("mobile.hrRequest.noTypes")} />;

  const input = (f: FormField) => {
    const label = `${localName(f.labelAr, f.labelEn)}${f.required ? "" : ` (${t("mobile.optional")})`}`;
    const error = fieldError(`answers.${f.key}`) ?? fieldError(f.key);
    if (f.kind === "select") {
      return (
        <Choice
          key={f.key}
          label={label}
          value={answers[f.key] ?? null}
          onChange={(v) => set(f.key, v)}
          error={error}
          options={(f.options ?? []).map((o) => ({ value: o.value, label: localName(o.labelAr, o.labelEn) }))}
        />
      );
    }
    return (
      <Field
        key={f.key}
        label={label}
        hint={f.kind === "date" ? t("mobile.dateHint") : undefined}
        value={answers[f.key] ?? ""}
        onChangeText={(v) => set(f.key, v)}
        multiline={f.kind === "textarea"}
        keyboardType={f.kind === "number" ? "decimal-pad" : f.kind === "date" ? "numbers-and-punctuation" : "default"}
        error={error}
      />
    );
  };

  return (
    <Screen>
      <Txt variant="muted">{t("hrRequests.submit.hint")}</Txt>
      <ErrorText error={types.error} />
      <Choice
        label={t("hrRequests.submit.type")}
        value={typeId}
        onChange={(v) => {
          setTypeId(v);
          setAnswers({});
        }}
        options={(types.data ?? []).map((x) => ({
          value: x.id,
          label: localName(x.nameAr, x.nameEn),
          hint: localName(x.descriptionAr, x.descriptionEn) || undefined,
        }))}
      />
      {type?.formSchema.fields.map(input)}
      <ErrorText error={action.error} />
      <Button
        label={action.busy ? t("hrRequests.submit.sending") : t("hrRequests.submit.send")}
        onPress={() => void submit()}
        busy={action.busy}
        disabled={!type}
      />
    </Screen>
  );
}
