import { cn } from "@dmhr/ui/lib/utils";
import { LEAVE_STATUSES, leaveListQuery } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { LEAVE_PAGE_SIZE, listLeaveRequests } from "@/server/dal/leave/views";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { RequestsTable } from "./parts";
import { leaveTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leave"))("requests.title") };
}

/** Leave requests in the member's reach (HR scoped, managers their team), pending first. */
export default async function LeaveRequestsPage({ params, searchParams }: PageProps<"/[tenantSlug]/leave">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const tabs = leaveTabs(ctx);
  const base = `/${ctx.tenantSlug}/leave`;
  if (!tabs.requests) {
    const first = (["calendar", "types", "policies", "opening"] as const).find((k) => tabs[k]);
    redirect(`${base}/${first ?? "calendar"}`);
  }
  const query = leaveListQuery.parse(await searchParams);
  const { rows, total } = await pageRead(listLeaveRequests(appDb(), ctx, query));
  const t = await getTranslations("leave.requests");
  const f = await getFormatter();
  const pages = Math.max(1, Math.ceil(total / LEAVE_PAGE_SIZE));
  const href = (over: { status?: string | null; page?: number }) => {
    const p = new URLSearchParams();
    const status = over.status === undefined ? query.status : over.status;
    if (status) p.set("status", status);
    if ((over.page ?? 1) > 1) p.set("page", String(over.page));
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };
  return (
    <div className="flex flex-col gap-4">
      <nav aria-label={t("statusFilter")} className="overflow-x-auto border-b">
        <ul className="flex gap-1">
          {[null, ...LEAVE_STATUSES].map((s) => {
            const current = (query.status ?? null) === s;
            return (
              <li key={s ?? "all"}>
                <Link
                  href={href({ status: s })}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "inline-flex h-10 items-center border-b-2 px-3 whitespace-nowrap text-muted-foreground hover:text-foreground",
                    current ? "border-primary font-medium text-foreground" : "border-transparent",
                  )}
                >
                  {s === null ? t("all") : t(`statuses.${s}`)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {rows.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <>
          <RequestsTable rows={rows} showEmployee hrefOf={(r) => `${base}/requests/${r.id}`} />
          {pages > 1 ? (
            <nav aria-label={t("pagination")} className="flex items-center gap-3">
              {query.page > 1 ? (
                <Link className="text-primary underline-offset-4 hover:underline" href={href({ page: query.page - 1 })}>
                  {t("previous")}
                </Link>
              ) : null}
              <span className="text-muted-foreground">
                {t("pageOf", { page: f.number(query.page), pages: f.number(pages) })}
              </span>
              {query.page < pages ? (
                <Link className="text-primary underline-offset-4 hover:underline" href={href({ page: query.page + 1 })}>
                  {t("next")}
                </Link>
              ) : null}
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
