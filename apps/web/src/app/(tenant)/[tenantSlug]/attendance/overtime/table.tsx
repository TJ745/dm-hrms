import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import type { OvertimeView } from "@/server/dal/attendance/overtime";
import { OvertimeSubmitDialog } from "../attendance-forms";
import { Minutes, REQUEST_VARIANT } from "../parts";

/**
 * Overtime records (CALCULATIONS §5.1, D50: paid). A pending record not yet in approval can be
 * sent for approval by whoever may: HR or a manager (overtime.manage) or the employee themself.
 */
export async function OvertimeTable({
  slug,
  items,
  showEmployee,
  canSubmit,
  self,
  timeOff,
}: {
  slug: string;
  items: OvertimeView[];
  showEmployee: boolean;
  canSubmit: boolean;
  self?: boolean;
  /** The plan has leave: overtime can be taken as time off (D52). */
  timeOff?: boolean;
}) {
  const t = await getTranslations("attendance.overtime");
  const ar = (await getLocale()) === "ar";
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            {showEmployee ? <TableHead>{t("employee")}</TableHead> : null}
            <TableHead>{t("workDate")}</TableHead>
            <TableHead>{t("kind")}</TableHead>
            <TableHead>{t("candidate")}</TableHead>
            <TableHead>{t("requested")}</TableHead>
            <TableHead>{t("approved")}</TableHead>
            <TableHead>{t("compensation")}</TableHead>
            <TableHead>{t("statusHead")}</TableHead>
            {canSubmit ? (
              <TableHead>
                <span className="sr-only">{t("actions")}</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((o) => (
            <TableRow key={o.id}>
              {showEmployee ? (
                <TableCell>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    href={`/${slug}/employees/${o.employeeId}/attendance?month=${o.workDate.slice(0, 7)}`}
                  >
                    {ar ? o.nameAr : o.nameEn}
                  </Link>{" "}
                  <bdi className="text-muted-foreground tabular">({o.employeeNumber})</bdi>
                </TableCell>
              ) : null}
              <TableCell className="whitespace-nowrap">
                <Day value={o.workDate} />
              </TableCell>
              <TableCell>{t(`kinds.${o.kind}`)}</TableCell>
              <TableCell>
                <Minutes value={o.candidateMinutes} />
              </TableCell>
              <TableCell>
                {o.requestedMinutes !== null ? <Minutes value={o.requestedMinutes} /> : <span aria-hidden>—</span>}
              </TableCell>
              <TableCell>
                <Minutes value={o.approvedMinutes} />
              </TableCell>
              <TableCell>{t(`compensations.${o.compensation}`)}</TableCell>
              <TableCell>
                <Badge variant={REQUEST_VARIANT[o.status] ?? "neutral"}>
                  {o.status === "pending" && o.inApproval ? t("inApproval") : t(`statuses.${o.status}`)}
                </Badge>
              </TableCell>
              {canSubmit ? (
                <TableCell>
                  {o.status === "pending" && !o.inApproval && o.candidateMinutes > 0 ? (
                    <OvertimeSubmitDialog slug={slug} overtimeId={o.id} self={self} timeOff={timeOff} />
                  ) : null}
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
