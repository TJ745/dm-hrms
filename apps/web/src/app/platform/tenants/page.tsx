import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Input } from "@dmhr/ui/components/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { PlusIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { tenants } from "@/server/dal/platform/console";
import { getPlatformContext, platformAllows, platformRead } from "@/server/dal/platform/context";
import { TENANT_STATUS_VARIANT } from "../_components/status";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("platform.tenants"))("title") };
}

const STATUSES = [
  "pending_verification",
  "trialing",
  "active",
  "past_due",
  "suspended",
  "cancelled",
  "purged",
] as const;
const filterSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum(STATUSES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});

export default async function TenantsPage({ searchParams }: PageProps<"/platform/tenants">) {
  const ctx = await getPlatformContext();
  const filter = filterSchema.parse(await searchParams);
  const result = await platformRead(() => tenants(ctx, filter));
  const t = await getTranslations("platform.tenants");
  const tStatus = await getTranslations("platform.tenantStatus");
  const query = (p: number) =>
    `/platform/tenants?${new URLSearchParams({ ...(filter.q ? { q: filter.q } : {}), ...(filter.status ? { status: filter.status } : {}), page: String(p) })}`;
  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description", { count: result.total })}
        actions={
          platformAllows(ctx, "platform.tenant.manage") ? (
            <Button asChild>
              <Link href="/platform/tenants/new">
                <PlusIcon aria-hidden />
                {t("create")}
              </Link>
            </Button>
          ) : null
        }
      />
      <form className="flex flex-wrap items-end gap-2" role="search">
        <label className="flex flex-col gap-1.5">
          <span className="text-caption text-muted-foreground">{t("search")}</span>
          <Input name="q" defaultValue={filter.q} className="w-64" />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-caption text-muted-foreground">{t("status")}</span>
          <select name="status" defaultValue={filter.status ?? ""} className="h-9 rounded-md border bg-card px-2">
            <option value="">{t("allStatuses")}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {tStatus(s)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="outline">
          <SearchIcon aria-hidden />
          {t("filter")}
        </Button>
      </form>
      {result.rows.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("name")}</TableHead>
                <TableHead>{t("slug")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead>{t("plan")}</TableHead>
                <TableHead>{t("created")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Link href={`/platform/tenants/${r.id}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <bdi className="font-mono text-caption">{r.slug}</bdi>
                  </TableCell>
                  <TableCell>
                    <Badge variant={TENANT_STATUS_VARIANT[r.status]}>{tStatus(r.status)}</Badge>
                  </TableCell>
                  <TableCell>
                    <bdi className="font-mono text-caption">
                      {r.planCode ?? "—"}
                      {r.interval ? ` · ${r.interval}` : ""}
                    </bdi>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <DateTime value={r.createdAt} withTime={false} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager page={filter.page} hasMore={filter.page * result.pageSize < result.total} href={query} />
    </>
  );
}
