import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Empty, ErrorText, Loading, Row, Screen, Txt } from "../../components/ui";
import { formatMoney } from "../../lib/format";
import { openPrivateFile } from "../../lib/open-file";
import { useApp } from "../../lib/session";
import type { Payslip } from "../../lib/types";
import { useTenantApi } from "../../lib/use-api";

/** Published payslips (MODULES J); the PDF opens through a short-lived link (D45). */
export default function Payslips() {
  const { t } = useTranslation();
  const app = useApp();
  const { data, error, loading, refreshing, reload } = useTenantApi<Payslip[]>("/payslips");
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<unknown>(null);

  const open = async (p: Payslip) => {
    setOpening(p.id);
    setOpenError(null);
    try {
      await openPrivateFile(app.slug, `/payslips/${p.id}/download-url`, `payslip-${p.period}.pdf`);
    } catch (e) {
      setOpenError(e);
    } finally {
      setOpening(null);
    }
  };

  if (loading) return <Loading />;
  return (
    <Screen refreshing={refreshing} onRefresh={() => void reload()}>
      <ErrorText error={error ?? openError} />
      {(data ?? []).length === 0 ? (
        <Empty title={t("payroll.payslip.none")} />
      ) : (
        (data ?? []).map((p) => (
          <Row
            key={p.id}
            title={t("payroll.payslip.heading", { period: p.period })}
            subtitle={
              opening === p.id
                ? t("mobile.loading")
                : `${t("payroll.payslip.net")}: ${formatMoney(p.net)}${p.runType !== "regular" ? ` · ${t(`payroll.runTypes.${p.runType}`)}` : ""}`
            }
            onPress={p.hasPdf ? () => void open(p) : undefined}
            end={p.hasPdf ? null : <Txt variant="muted">{t("payroll.payslip.pdfPending")}</Txt>}
          />
        ))
      )}
    </Screen>
  );
}
