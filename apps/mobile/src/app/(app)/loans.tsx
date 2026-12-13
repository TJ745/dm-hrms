import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Badge, Button, Card, Empty, ErrorText, Loading, Screen, Txt } from "../../components/ui";
import { formatDate, formatMoney, formatNumber, localName } from "../../lib/format";
import { useApp } from "../../lib/session";
import type { Loan } from "../../lib/types";
import { useTenantApi } from "../../lib/use-api";

/** My loans and advances (MODULES K): what's left and how it's repaid. */
export default function Loans() {
  const { t } = useTranslation();
  const router = useRouter();
  const app = useApp();
  const { data, error, loading, refreshing, reload } = useTenantApi<Loan[]>("/loans");
  if (loading) return <Loading />;
  return (
    <Screen refreshing={refreshing} onRefresh={() => void reload()}>
      {app.can.loanRequest ? (
        <Button label={t("loans.request.button")} onPress={() => router.push("/loan-request")} />
      ) : null}
      <ErrorText error={error} />
      {(data ?? []).length === 0 ? (
        <Empty title={t("mobile.loans.none")} />
      ) : (
        (data ?? []).map((l) => (
          <Card key={l.id}>
            <Txt variant="label">{localName(l.typeNameAr, l.typeNameEn)}</Txt>
            <Txt>{formatMoney(l.principal)}</Txt>
            <Txt variant="muted">
              {t("mobile.loans.outstanding", { amount: formatMoney(l.outstanding) })} ·{" "}
              {t("mobile.loans.installments", { count: l.installmentCount, n: formatNumber(l.installmentCount) })}
            </Txt>
            <Txt variant="muted">{formatDate(l.createdAt)}</Txt>
            <Badge status={l.status} label={t(`loans.statuses.${l.status}`)} />
          </Card>
        ))
      )}
    </Screen>
  );
}
