import "server-only";
import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { FileDownIcon } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import type { PayslipView } from "@/server/dal/payroll/payslips";
import { PayLines } from "./payslip-view";

/** A payslip's page, shared by self-service and payroll staff. */
export async function PayslipPage({ slug, slip }: { slug: string; slip: PayslipView }) {
  const t = await getTranslations("payroll.payslip");
  const tr = await getTranslations("payroll.runs");
  const ar = (await getLocale()) === "ar";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-h2 font-semibold">{t("heading", { period: slip.period })}</h2>
          <p className="text-muted-foreground">
            {ar ? slip.companyNameAr : slip.companyNameEn} · {ar ? slip.nameAr : slip.nameEn} (
            <bdi className="tabular">{slip.employeeNumber}</bdi>)
          </p>
          <span className="flex flex-wrap gap-2">
            {slip.runType !== "regular" ? <Badge variant="neutral">{tr(`types.${slip.runType}`)}</Badge> : null}
            {slip.runStatus === "reversed" ? <Badge variant="danger">{t("reversed")}</Badge> : null}
            {!slip.published ? <Badge variant="warning">{t("unpublished")}</Badge> : null}
          </span>
        </div>
        {slip.hasPdf ? (
          <Button asChild variant="outline" size="sm">
            <a href={`/${slug}/payroll/payslips/${slip.id}/pdf`} target="_blank" rel="noopener">
              <FileDownIcon aria-hidden />
              {t("pdf")}
            </a>
          </Button>
        ) : (
          <p className="text-caption text-muted-foreground">{t("pdfPending")}</p>
        )}
      </div>
      <PayLines
        lines={slip.lines}
        gross={slip.gross}
        deductions={slip.deductions}
        net={slip.net}
        employerCost={slip.employerCost}
      />
    </div>
  );
}
