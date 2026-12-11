import "server-only";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { getLocale, getTranslations } from "next-intl/server";
import { getFormatter } from "@/server/format";

export type PayLineView = {
  code: string;
  lineType: "earning" | "deduction" | "employer_cost";
  labelAr: string;
  labelEn: string;
  quantity: string | null;
  rate: string | null;
  amount: string;
  trace?: Record<string, unknown>;
};

/** Earnings, deductions (and, for payroll staff, employer costs) with their totals. */
export async function PayLines({
  lines,
  gross,
  deductions,
  net,
  employerCost,
  showTrace,
}: {
  lines: PayLineView[];
  gross: string;
  deductions: string;
  net: string;
  employerCost?: string | null;
  showTrace?: boolean;
}) {
  const t = await getTranslations("payroll.payslip");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  const groups = (["earning", "deduction", "employer_cost"] as const).filter((g) =>
    lines.some((l) => l.lineType === g),
  );
  const totalOf = { earning: gross, deduction: deductions, employer_cost: employerCost ?? null };
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <section key={g} className="rounded-lg border bg-card" aria-labelledby={`slip-${g}`}>
          <h3 id={`slip-${g}`} className="border-b px-3 py-2 font-medium">
            {t(`groups.${g}`)}
          </h3>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("item")}</TableHead>
                <TableHead className="text-end">{t("quantity")}</TableHead>
                <TableHead className="text-end">{t("amount")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines
                .filter((l) => l.lineType === g)
                .map((l) => (
                  <TableRow key={l.code} className="align-top">
                    <TableCell>
                      {ar ? l.labelAr : l.labelEn}
                      {showTrace && l.trace && Object.keys(l.trace).length > 0 ? (
                        <details className="mt-1 text-caption text-muted-foreground">
                          <summary>{t("trace")}</summary>
                          <pre className="whitespace-pre-wrap font-mono" dir="ltr">
                            {JSON.stringify(l.trace, null, 1)}
                          </pre>
                        </details>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-end tabular">{l.quantity ?? ""}</TableCell>
                    <TableCell className="text-end tabular">{f.money(l.amount)}</TableCell>
                  </TableRow>
                ))}
              {totalOf[g] !== null ? (
                <TableRow className="font-semibold">
                  <TableCell>{t(`totals.${g}`)}</TableCell>
                  <TableCell />
                  <TableCell className="text-end tabular">{f.money(totalOf[g]!)}</TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </section>
      ))}
      <p className="flex items-center justify-between rounded-lg border-2 border-foreground p-3 text-h3 font-semibold">
        <span>{t("net")}</span>
        <span className="tabular">{f.money(net)}</span>
      </p>
    </div>
  );
}
