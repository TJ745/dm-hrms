import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import type { AssignmentView } from "@/server/dal/attendance/schedules";
import { EndAssignmentDialog, WithdrawAssignmentButton } from "./shift-forms";

/**
 * An employee's schedule assignments, newest first. One that has started can be ended (its
 * past stays); one still to come can be withdrawn.
 */
export async function AssignmentsTable({
  slug,
  items,
  canManage,
  today,
}: {
  slug?: string;
  items: AssignmentView[];
  canManage: boolean;
  today: string;
}) {
  const t = await getTranslations("shifts");
  const tw = await getTranslations("organization.weekdays");
  if (items.length === 0) return <p className="text-muted-foreground">{t("assignments.none")}</p>;
  const what = (a: AssignmentView) => {
    if (a.kind === "fixed_shift") return <bdi>{a.shiftCode}</bdi>;
    if (a.kind === "rotation")
      return (
        <>
          <bdi>{a.rotationCode}</bdi>{" "}
          <span className="text-caption text-muted-foreground">
            {t("assignments.anchor")} <Day value={a.rotationAnchorDate} />
          </span>
        </>
      );
    return (
      <span className="text-caption">
        {(a.weeklyCodes ?? []).map((code, i) => `${tw(String(i))}: ${code ?? t("assign.rest")}`).join(" · ")}
      </span>
    );
  };
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("assignments.from")}</TableHead>
            <TableHead>{t("assignments.to")}</TableHead>
            <TableHead>{t("assignments.layer")}</TableHead>
            <TableHead>{t("assignments.kind")}</TableHead>
            <TableHead>{t("assignments.what")}</TableHead>
            {canManage ? (
              <TableHead>
                <span className="sr-only">{t("assignments.actions")}</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((a) => {
            const ended = a.lastDay !== null && a.lastDay < today;
            return (
              <TableRow key={a.id} className="align-top">
                <TableCell className="whitespace-nowrap">
                  <Day value={a.effectiveFrom} />
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {a.lastDay ? <Day value={a.lastDay} /> : t("assignments.openEnded")}
                </TableCell>
                <TableCell>
                  <Badge variant={a.layer === "seasonal" ? "info" : "neutral"}>{t(`assign.layers.${a.layer}`)}</Badge>
                  {a.label ? <span className="ms-2 text-caption text-muted-foreground">{a.label}</span> : null}
                </TableCell>
                <TableCell>{t(`assign.kinds.${a.kind}`)}</TableCell>
                <TableCell>{what(a)}</TableCell>
                {canManage && slug ? (
                  <TableCell>
                    {!a.started ? (
                      <WithdrawAssignmentButton slug={slug} assignmentId={a.id} />
                    ) : !ended ? (
                      <EndAssignmentDialog slug={slug} assignmentId={a.id} min={today} />
                    ) : null}
                  </TableCell>
                ) : canManage ? (
                  <TableCell />
                ) : null}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
