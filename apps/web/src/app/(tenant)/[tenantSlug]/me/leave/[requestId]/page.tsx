import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { usable } from "@/server/context";
import { getLeaveRequest } from "@/server/dal/leave/views";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { RequestDetailView } from "../../../leave/parts";
import { loadMe } from "../../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leave.detail"))("title") };
}

/** One of the employee's own requests: withdraw it, or ask to cancel approved leave (D53). */
export default async function MyLeaveRequestPage({ params }: PageProps<"/[tenantSlug]/me/leave/[requestId]">) {
  const { tenantSlug, requestId } = await params;
  if (!uuid.safeParse(requestId).success) notFound();
  const { ctx, employee } = await loadMe(tenantSlug);
  if (!employee) return null;
  if (!usable(ctx, "self.leave.view")) notFound();
  const detail = await pageRead(getLeaveRequest(appDb(), ctx, requestId));
  const t = await getTranslations("leave.detail");
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${ctx.tenantSlug}/me/leave`}>
        {t("backMine")}
      </Link>
      <h2 className="text-h2 font-semibold">{t("title")}</h2>
      <RequestDetailView slug={ctx.tenantSlug} detail={detail} />
    </>
  );
}
