import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { usable } from "@/server/context";
import { listMyHrRequests, requestableHrRequestTypes } from "@/server/dal/engagement/hr-requests";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { SubmitHrRequestDialog } from "../../requests/request-forms";
import { HrRequestTable } from "../../requests/shared";
import { loadMe } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("me.tabs"))("requests") };
}

/** The employee's requests to HR and a new one (MODULES M, D66). */
export default async function MyHrRequestsPage({ params }: PageProps<"/[tenantSlug]/me/requests">) {
  const { tenantSlug } = await params;
  const { ctx, employee } = await loadMe(tenantSlug);
  if (!employee || !usable(ctx, "self.hr_request.submit")) notFound();
  const db = appDb();
  const [rows, types] = await Promise.all([
    pageRead(listMyHrRequests(db, ctx)),
    requestableHrRequestTypes(db, ctx).catch(() => []),
  ]);
  const t = await getTranslations("hrRequests");
  const slug = ctx.tenantSlug;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <SubmitHrRequestDialog slug={slug} types={types} />
      </div>
      {rows.length === 0 ? (
        <EmptyState title={t("list.mineEmpty")} />
      ) : (
        <HrRequestTable rows={rows} href={(id) => `/${slug}/requests/${id}`} showEmployee={false} />
      )}
    </div>
  );
}
