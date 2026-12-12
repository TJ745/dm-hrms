import { HR_REQUEST_STATUSES } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { HR_REQUESTS_PAGE, listHrRequests } from "@/server/dal/engagement/hr-requests";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { HrRequestTable, RequestsHeader, requestTabs } from "./shared";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("hrRequests"))("title") };
}

/** HR's queue (MODULES M, D66): requests of the employees in the member's scope, open ones first. */
export default async function HrRequestsPage({ params, searchParams }: PageProps<"/[tenantSlug]/requests">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const tabs = requestTabs(ctx);
  if (!tabs.queue) {
    if (tabs.types) redirect(`/${ctx.tenantSlug}/requests/types`);
    notFound();
  }
  const sp = await searchParams;
  const status =
    typeof sp.status === "string" && (HR_REQUEST_STATUSES as readonly string[]).includes(sp.status)
      ? sp.status
      : undefined;
  const page = Math.max(1, Number(sp.page) || 1);
  const { rows, total } = await pageRead(listHrRequests(appDb(), ctx, { status, page }));
  const t = await getTranslations("hrRequests");
  const slug = ctx.tenantSlug;
  const qs = (s: string | undefined, p = 1) => `/${slug}/requests?${s ? `status=${s}&` : ""}page=${p}`;
  return (
    <>
      <RequestsHeader ctx={ctx} />
      <nav aria-label={t("list.filter")}>
        <ul className="flex flex-wrap gap-2">
          {[undefined, ...HR_REQUEST_STATUSES].map((s) => (
            <li key={s ?? "all"}>
              <Link
                href={qs(s)}
                aria-current={s === status ? "page" : undefined}
                className={`inline-flex rounded-md border px-3 py-1.5 ${s === status ? "border-primary font-medium" : "bg-card hover:bg-muted"}`}
              >
                {s ? t(`statuses.${s}`) : t("list.all")}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {rows.length === 0 ? (
        <EmptyState title={t("list.empty")} />
      ) : (
        <HrRequestTable rows={rows} href={(id) => `/${slug}/requests/${id}`} showEmployee />
      )}
      <Pager page={page} hasMore={page * HR_REQUESTS_PAGE < total} href={(p) => qs(status, p)} />
    </>
  );
}
