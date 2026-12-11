import "server-only";
import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type { LoanListItem } from "@/server/dal/loans/loans";
import { getFormatter } from "@/server/format";
import { StatusBadge } from "../payroll/parts";

/** Loans in a table; `href` opens one (staff or self-service page). */
export async function LoanTable({
  rows,
  href,
  showEmployee,
}: {
  rows: LoanListItem[];
  href: (id: string) => string;
  showEmployee: boolean;
}) {
  const t = await getTranslations("loans.list");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            {showEmployee ? <TableHead>{t("employee")}</TableHead> : null}
            <TableHead>{t("type")}</TableHead>
            <TableHead className="text-end">{t("principal")}</TableHead>
            <TableHead className="text-end">{t("outstanding")}</TableHead>
            <TableHead>{t("status")}</TableHead>
            <TableHead>{t("requested")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((l) => (
            <TableRow key={l.id}>
              {showEmployee ? (
                <TableCell>
                  {ar ? l.nameAr : l.nameEn}
                  <bdi className="block font-mono text-caption text-muted-foreground">{l.employeeNumber}</bdi>
                </TableCell>
              ) : null}
              <TableCell>
                <Link className="underline-offset-4 hover:underline" href={href(l.id)}>
                  {ar ? l.typeNameAr : l.typeNameEn}
                </Link>
                {l.overCap ? (
                  <Badge variant="warning" className="ms-2">
                    {t("overCap")}
                  </Badge>
                ) : null}
              </TableCell>
              <TableCell className="text-end tabular">{f.money(l.principal)}</TableCell>
              <TableCell className="text-end tabular">{f.money(l.outstanding)}</TableCell>
              <TableCell>
                <StatusBadge status={l.status} ns="loans.statuses" />
              </TableCell>
              <TableCell>{f.date(l.createdAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
