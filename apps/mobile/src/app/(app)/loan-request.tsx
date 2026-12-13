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
  Txt,
  useFieldError,
} from "../../components/ui";
import { type Picked, uploadAttachment } from "../../lib/attach";
import { formatMoney, formatNumber, localName } from "../../lib/format";
import { useApp } from "../../lib/session";
import type { LoanOptions } from "../../lib/types";
import { useTenantAction, useTenantApi } from "../../lib/use-api";

/**
 * A loan or advance (MODULES K). The server checks the type's limits and the recovery cap
 * (D58); a type that allows going over the cap needs the employee's signed consent.
 */
export default function LoanRequest() {
  const { t } = useTranslation();
  const router = useRouter();
  const app = useApp();
  const options = useTenantApi<LoanOptions>("/loans/options");
  const [typeId, setTypeId] = useState<string | null>(null);
  const [principal, setPrincipal] = useState("");
  const [installments, setInstallments] = useState("1");
  const [firstPeriod, setFirstPeriod] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [consent, setConsent] = useState<Picked | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const action = useTenantAction();
  const fieldError = useFieldError(action.error);
  const [done, setDone] = useState<string | null>(null);

  const type = options.data?.types.find((x) => x.id === typeId) ?? null;
  const period = firstPeriod ?? options.data?.earliestPeriod ?? "";

  const submit = async () => {
    if (!type) return;
    setUploadError(null);
    let consentFileId: string | undefined;
    if (consent) {
      setUploading(true);
      try {
        consentFileId = await uploadAttachment(app.slug, "/loans/uploads", consent);
      } catch (e) {
        setUploadError(e);
        return;
      } finally {
        setUploading(false);
      }
    }
    const res = await action.run<{ status: string }>("/loans", "POST", {
      loanTypeId: type.id,
      principal,
      installmentCount: installments,
      firstPeriod: period,
      reason: reason || undefined,
      consentFileId,
    });
    if (res) setDone(res.data.status);
  };

  if (options.loading) return <Loading />;
  if (done) {
    return (
      <Screen>
        <Notice tone="success">{t(done === "approved" ? "loans.request.approved" : "loans.request.submitted")}</Notice>
        <Button label={t("mobile.done")} onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!options.data || options.data.types.length === 0) {
    return (
      <Screen>
        <ErrorText error={options.error} />
        <Empty title={t("mobile.loans.noTypes")} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Txt variant="muted">{t("loans.request.hint")}</Txt>
      <Choice
        label={t("loans.request.type")}
        value={typeId}
        onChange={setTypeId}
        error={fieldError("loanTypeId")}
        options={options.data.types.map((x) => ({
          value: x.id,
          label: localName(x.nameAr, x.nameEn),
          hint: t("loans.request.limits", {
            installments: formatNumber(x.maxInstallments),
            max: x.maxAmount ? formatMoney(x.maxAmount) : t("loans.request.noMax"),
          }),
        }))}
      />
      <Field
        label={t("loans.request.principal")}
        value={principal}
        onChangeText={setPrincipal}
        keyboardType="decimal-pad"
        error={fieldError("principal")}
      />
      <Field
        label={t("loans.request.installments")}
        value={installments}
        onChangeText={setInstallments}
        keyboardType="number-pad"
        error={fieldError("installmentCount")}
      />
      <Field
        label={t("loans.request.firstPeriod")}
        hint={t("mobile.monthHint")}
        value={period}
        onChangeText={setFirstPeriod}
        keyboardType="numbers-and-punctuation"
        error={fieldError("firstPeriod")}
      />
      <Field
        label={t("loans.request.reason")}
        value={reason}
        onChangeText={setReason}
        multiline
        error={fieldError("reason")}
      />
      {type?.capPolicy === "allow_with_consent" ? (
        <>
          <Txt variant="muted">{t("loans.request.consentHint")}</Txt>
          <Attachment file={consent} onChange={setConsent} />
        </>
      ) : null}
      <ErrorText error={uploadError ?? action.error} />
      <Button
        label={action.busy || uploading ? t("loans.request.sending") : t("loans.request.send")}
        onPress={() => void submit()}
        busy={action.busy || uploading}
        disabled={!type || !principal}
      />
    </Screen>
  );
}
