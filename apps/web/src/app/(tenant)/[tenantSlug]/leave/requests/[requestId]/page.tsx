import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getLeaveRequest } from "@/server/dal/leave/views";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { RequestDetailView } from "../../parts";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leave.detail"))("title") };
}

/** One leave request, for HR and the manager (MODULES I). Decisions are made in Approvals. */
export default async function LeaveRequestPage({ params }: PageProps<"/[tenantSlug]/leave/requests/[requestId]">) {
  const { tenantSlug, requestId } = await params;
  if (!uuid.safeParse(requestId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const detail = await pageRead(getLeaveRequest(appDb(), ctx, requestId));
  const t = await getTranslations("leave.detail");
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${ctx.tenantSlug}/leave`}>
        {t("back")}
      </Link>
      <h2 className="text-h2 font-semibold">{t("title")}</h2>
      <RequestDetailView slug={ctx.tenantSlug} detail={detail} />
    </>
  );
}
