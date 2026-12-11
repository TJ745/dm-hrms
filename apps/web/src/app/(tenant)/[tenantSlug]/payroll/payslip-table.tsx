import "server-only";
import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { PayslipListItem } from "@/server/dal/payroll/payslips";
import { getFormatter } from "@/server/format";

export async function PayslipTable({
  slug,
  rows,
  href,
  showPublished,
}: {
  slug: string;
  rows: PayslipListItem[];
  href: (id: string) => string;
  showPublished?: boolean;
}) {
  const t = await getTranslations("payroll.payslip");
  const tr = await getTranslations("payroll.runs");
  const f = await getFormatter();
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("period")}</TableHead>
            <TableHead>{t("kind")}</TableHead>
            <TableHead className="text-end">{t("net")}</TableHead>
            <TableHead>{t("pdf")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((p) => (
            <TableRow key={p.id}>
              <TableCell>
                <Link className="underline-offset-4 hover:underline" href={href(p.id)}>
                  <bdi className="tabular">{p.period}</bdi>
                </Link>
                {p.runStatus === "reversed" ? (
                  <Badge variant="danger" className="ms-2">
                    {t("reversed")}
                  </Badge>
                ) : null}
                {showPublished && !p.published ? (
                  <Badge variant="warning" className="ms-2">
                    {t("unpublished")}
                  </Badge>
                ) : null}
              </TableCell>
              <TableCell>{tr(`types.${p.runType}`)}</TableCell>
              <TableCell className="text-end tabular">{f.money(p.net)}</TableCell>
              <TableCell>
                {p.hasPdf ? (
                  <a
                    className="underline"
                    href={`/${slug}/payroll/payslips/${p.id}/pdf`}
                    target="_blank"
                    rel="noopener"
                  >
                    {t("pdf")}
                  </a>
                ) : (
                  <span className="text-muted-foreground">{t("pdfPending")}</span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
