import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { auditLogFilter } from "@dmhr/validation";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { listAuditLog } from "@/server/dal/audit-log";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("audit"))("title") };
}

/** Changes before and after, shown as code (field names are technical, values aren't translated). */
function Changes({ value }: { value: unknown }) {
  if (!value || typeof value !== "object") return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 font-mono text-caption" dir="ltr">
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="break-all">
            {Array.isArray(v) && v.length === 2
              ? `${JSON.stringify(v[0])} → ${JSON.stringify(v[1])}`
              : JSON.stringify(v)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The audit log (MODULES D). Reading it is itself audited. */
export default async function AuditPage({ params, searchParams }: PageProps<"/[tenantSlug]/audit">) {
  const { tenantSlug } = await params;
  const filter = auditLogFilter.parse(await searchParams);
  const ctx = await getTenantContext(tenantSlug);
  const { items, hasMore } = await pageRead(listAuditLog(appDb(), ctx, filter));
  const t = await getTranslations("audit");
  const slug = ctx.tenantSlug;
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
                <TableHead>{t("action")}</TableHead>
                <TableHead>{t("changes")}</TableHead>
                <TableHead>{t("ip")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((e) => (
                <TableRow key={e.id} className="align-top">
                  <TableCell className="whitespace-nowrap">
                    <DateTime value={e.occurredAt} />
                  </TableCell>
                  <TableCell>{e.actorName ?? t(`actorTypes.${e.actorType}`)}</TableCell>
                  <TableCell>
                    <bdi className="font-mono text-caption">{e.action}</bdi>
                  </TableCell>
                  <TableCell className="min-w-64">
                    <Changes value={e.changes} />
                  </TableCell>
                  <TableCell>
                    <bdi className="font-mono text-caption">{e.ip ?? "—"}</bdi>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager
        page={filter.page}
        hasMore={hasMore}
        href={(p) => `/${slug}/audit?page=${p}${filter.entityType ? `&entityType=${filter.entityType}` : ""}`}
      />
    </>
  );
}
