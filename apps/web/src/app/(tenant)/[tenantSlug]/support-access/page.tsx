import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { listSupportGrants } from "@/server/dal/support";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { DecideControls, RevokeControl } from "./grant-controls";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("supportAccess"))("title") };
}

const VARIANT = {
  requested: "info",
  approved: "success",
  rejected: "neutral",
  revoked: "neutral",
  expired: "neutral",
} as const;

/** Dm HR support asks; the account owner decides, for a limited time (MODULES A, PERMISSIONS §6). */
export default async function SupportAccessPage({ params }: PageProps<"/[tenantSlug]/support-access">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const grants = await pageRead(listSupportGrants(appDb(), ctx));
  const t = await getTranslations("supportAccess");
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      {grants.length === 0 ? (
        <EmptyState title={t("empty")} body={t("emptyBody")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("requester")}</TableHead>
                <TableHead>{t("reason")}</TableHead>
                <TableHead>{t("duration")}</TableHead>
                <TableHead>{t("requestedAt")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {grants.map((g) => (
                <TableRow key={g.id} className="align-top">
                  <TableCell>
                    <p className="font-medium">{g.requesterName}</p>
                    <bdi className="text-caption text-muted-foreground" dir="ltr">
                      {g.requesterEmail}
                    </bdi>
                  </TableCell>
                  <TableCell className="min-w-64 whitespace-pre-wrap">{g.reason}</TableCell>
                  <TableCell>{t("hours", { count: g.hours })}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <DateTime value={g.requestedAt} />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <Badge variant={VARIANT[g.status]}>{t(`statuses.${g.status}`)}</Badge>
                      {g.status === "approved" && g.endsAt ? (
                        <span className="text-caption text-muted-foreground">
                          {t("until")} <DateTime value={g.endsAt} />
                        </span>
                      ) : null}
                      {g.status === "approved" && g.includeSensitive ? (
                        <span className="text-caption text-warning">{t("sensitiveIncluded")}</span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    {g.status === "requested" ? (
                      <DecideControls slug={ctx.tenantSlug} grantId={g.id} requester={g.requesterName} />
                    ) : g.status === "approved" ? (
                      <RevokeControl slug={ctx.tenantSlug} grantId={g.id} />
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
