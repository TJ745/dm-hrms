import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { DateTime } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { invoices } from "@/server/dal/platform/console";
import { getPlatformContext, platformAllows, platformRead } from "@/server/dal/platform/context";
import { getFormatter } from "@/server/format";
import { ZATCA_STATUS_VARIANT } from "../_components/status";
import { RetryZatca } from "./retry-button";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("platform.invoices"))("title") };
}

const ZATCA = ["pending", "cleared", "rejected"] as const;
const filterSchema = z.object({
  zatca: z.enum(ZATCA).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});

/** Every tenant's invoices and credit notes, with their ZATCA clearance (D35). */
export default async function PlatformInvoicesPage({ searchParams }: PageProps<"/platform/invoices">) {
  const ctx = await getPlatformContext();
  const filter = filterSchema.parse(await searchParams);
  const r = await platformRead(() => invoices(ctx, filter));
  const t = await getTranslations("platform.invoices");
  const tBilling = await getTranslations("billing.invoices");
  const f = await getFormatter();
  const canRetry = platformAllows(ctx, "platform.billing.manage");
  const href = (p: number, zatca = filter.zatca) =>
    `/platform/invoices?${new URLSearchParams({ ...(zatca ? { zatca } : {}), page: String(p) })}`;
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      <nav className="flex flex-wrap gap-2" aria-label={t("filter")}>
        <Button asChild size="sm" variant={filter.zatca ? "outline" : "default"}>
          <Link href="/platform/invoices">{t("all")}</Link>
        </Button>
        {ZATCA.map((z) => (
          <Button key={z} asChild size="sm" variant={filter.zatca === z ? "default" : "outline"}>
            <Link href={href(1, z)}>{tBilling(`zatcaStatuses.${z}`)}</Link>
          </Button>
        ))}
      </nav>
      {r.rows.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tBilling("number")}</TableHead>
                <TableHead>{t("tenant")}</TableHead>
                <TableHead>{tBilling("date")}</TableHead>
                <TableHead>{tBilling("kind")}</TableHead>
                <TableHead className="text-end">{tBilling("total")}</TableHead>
                <TableHead>{tBilling("status")}</TableHead>
                <TableHead>{tBilling("zatca")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.rows.map((i) => (
                <TableRow key={i.id} className="align-top">
                  <TableCell>
                    <bdi className="font-mono">{i.number}</bdi>
                  </TableCell>
                  <TableCell>
                    <Link href={`/platform/tenants/${i.tenant.id}`} className="hover:underline">
                      {i.tenant.name}
                    </Link>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {i.issuedAt ? <DateTime value={i.issuedAt} /> : "—"}
                  </TableCell>
                  <TableCell>{tBilling(`kinds.${i.kind}`)}</TableCell>
                  <TableCell className="text-end tabular">{f.money(i.total)}</TableCell>
                  <TableCell>{tBilling(`statuses.${i.status}`)}</TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <Badge variant={ZATCA_STATUS_VARIANT[i.zatcaStatus]}>
                        {tBilling(`zatcaStatuses.${i.zatcaStatus}`)}
                      </Badge>
                      {i.zatcaAttempts > 0 && i.zatcaStatus !== "cleared" ? (
                        <span className="text-caption text-muted-foreground">
                          {t("attempts", { count: i.zatcaAttempts })}
                        </span>
                      ) : null}
                      {i.zatcaStatus === "rejected" && i.zatcaMessages ? (
                        <details className="text-caption">
                          <summary>{t("messages")}</summary>
                          <pre className="max-w-md overflow-x-auto whitespace-pre-wrap font-mono" dir="ltr">
                            {JSON.stringify(i.zatcaMessages, null, 2)}
                          </pre>
                        </details>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    {canRetry && i.zatcaStatus === "rejected" ? <RetryZatca invoiceId={i.id} /> : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pager page={filter.page} hasMore={filter.page * r.pageSize < r.total} href={(p) => href(p)} />
    </>
  );
}
