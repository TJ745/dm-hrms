import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { pageInput } from "@dmhr/validation";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { listAccessEvents } from "@/server/dal/audit-log";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("access"))("title") };
}

/** Who opened the workspace, and from where (MODULES D, `audit.login.view`). */
export default async function AccessPage({ params, searchParams }: PageProps<"/[tenantSlug]/access">) {
  const { tenantSlug } = await params;
  const page = pageInput.parse((await searchParams).page);
  const ctx = await getTenantContext(tenantSlug);
  const { items, hasMore } = await pageRead(listAccessEvents(appDb(), ctx, { page }));
  const t = await getTranslations("access");
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      {items.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("when")}</TableHead>
                <TableHead>{t("who")}</TableHead>
                <TableHead>{t("ip")}</TableHead>
                <TableHead>{t("device")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="whitespace-nowrap">
                    <DateTime value={e.at} />
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-col">
                      <span>{e.name}</span>
                      <bdi className="text-caption text-muted-foreground">{e.email}</bdi>
                    </span>
                  </TableCell>
                  <TableCell>
                    <bdi className="font-mono text-caption">{e.ip ?? "—"}</bdi>
                  </TableCell>
                  <TableCell className="max-w-80 truncate" title={e.userAgent ?? undefined}>
                    <bdi className="text-caption">{e.userAgent ?? "—"}</bdi>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager page={page} hasMore={hasMore} href={(p) => `/${ctx.tenantSlug}/access?page=${p}`} />
    </>
  );
}
