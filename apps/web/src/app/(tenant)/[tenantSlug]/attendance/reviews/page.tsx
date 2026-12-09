import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import { EmptyState } from "@/components/page-header";
import { pendingReviews } from "@/server/dal/attendance/days";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { ReviewButtons } from "../attendance-forms";
import { Clock } from "../parts";
import { attendanceTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("attendance"))("reviews.title") };
}

/**
 * Flagged punches (CALCULATIONS §4.2): outside the geofence under the FLAG policy, or from a
 * mock location. They don't count until HR accepts them; a rejected punch is voided.
 */
export default async function ReviewsPage({ params }: PageProps<"/[tenantSlug]/attendance/reviews">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!attendanceTabs(ctx).reviews) notFound();
  const items = await pageRead(pendingReviews(appDb(), ctx));
  const t = await getTranslations("attendance");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  if (items.length === 0) return <EmptyState title={t("reviews.empty")} body={t("reviews.emptyBody")} />;
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("board.employee")}</TableHead>
            <TableHead>{t("reviews.workDate")}</TableHead>
            <TableHead>{t("reviews.punch")}</TableHead>
            <TableHead>{t("reviews.why")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("reviews.decide")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((r) => {
            const label = `${t(`punch.${r.type}`)} ${f.dateTime(r.at)} (${ar ? r.nameAr : r.nameEn})`;
            return (
              <TableRow key={r.eventId}>
                <TableCell>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    href={`/${ctx.tenantSlug}/employees/${r.employeeId}/attendance?month=${r.workDate.slice(0, 7)}`}
                  >
                    {ar ? r.nameAr : r.nameEn}
                  </Link>{" "}
                  <bdi className="text-muted-foreground tabular">({r.employeeNumber})</bdi>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <Day value={r.workDate} />
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {t(`punch.${r.type}`)} <Clock value={r.at} />
                  <span className="text-caption text-muted-foreground"> · {t(`method.${r.method}`)}</span>
                </TableCell>
                <TableCell className="flex flex-wrap gap-1">
                  {r.outOfFence ? <Badge variant="warning">{t("flags.outOfFence")}</Badge> : null}
                  {r.mockLocation ? <Badge variant="danger">{t("flags.mockLocation")}</Badge> : null}
                </TableCell>
                <TableCell>
                  <ReviewButtons slug={ctx.tenantSlug} eventId={r.eventId} label={label} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
