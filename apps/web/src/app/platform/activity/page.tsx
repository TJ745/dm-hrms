import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { activity } from "@/server/dal/platform/console";
import { getPlatformContext, platformRead } from "@/server/dal/platform/context";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("platform.activity"))("title") };
}

const filterSchema = z.object({
  tenantId: z.uuid().optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});

/** The platform audit log: every staff action, append-only (MODULES A). */
export default async function ActivityPage({ searchParams }: PageProps<"/platform/activity">) {
  const ctx = await getPlatformContext();
  const filter = filterSchema.parse(await searchParams);
  const r = await platformRead(() => activity(ctx, filter));
  const t = await getTranslations("platform.activity");
  const href = (p: number) =>
    `/platform/activity?${new URLSearchParams({ ...(filter.tenantId ? { tenantId: filter.tenantId } : {}), page: String(p) })}`;
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      {r.rows.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("when")}</TableHead>
                <TableHead>{t("who")}</TableHead>
                <TableHead>{t("action")}</TableHead>
                <TableHead>{t("tenant")}</TableHead>
                <TableHead>{t("details")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.rows.map((a) => (
                <TableRow key={a.id} className="align-top">
                  <TableCell className="whitespace-nowrap">
                    <DateTime value={a.occurredAt} />
                  </TableCell>
                  <TableCell>{a.actor ?? t("system")}</TableCell>
                  <TableCell>
                    <bdi className="font-mono text-caption">{a.action}</bdi>
                  </TableCell>
                  <TableCell>
                    {a.tenantId ? (
                      <Link href={`/platform/tenants/${a.tenantId}`} className="hover:underline">
                        {a.tenant ?? a.tenantId}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="min-w-64">
                    <pre className="max-w-lg overflow-x-auto whitespace-pre-wrap font-mono text-caption" dir="ltr">
                      {JSON.stringify(a.details)}
                    </pre>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager page={filter.page} hasMore={filter.page * r.pageSize < r.total} href={href} />
    </>
  );
}
