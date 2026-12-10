import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { usable } from "@/server/context";
import { EmployeeLeave } from "../../leave/employee-leave";
import { loadMe } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("me.tabs"))("leave") };
}

/** The employee's own leave (D46, MODULES I): balances, the projected balance when asking, requests. */
export default async function MyLeavePage({ params, searchParams }: PageProps<"/[tenantSlug]/me/leave">) {
  const { tenantSlug } = await params;
  const { ctx, employee } = await loadMe(tenantSlug);
  if (!employee) return null;
  if (!usable(ctx, "self.leave.view")) notFound();
  const type = (await searchParams).type;
  const slug = ctx.tenantSlug;
  return (
    <EmployeeLeave
      ctx={ctx}
      employeeId={null}
      base={`/${slug}/me/leave`}
      requestHref={(id) => `/${slug}/me/leave/${id}`}
      canRequest={usable(ctx, "self.leave.request") && employee.status !== "exited"}
      canAdjust={false}
      ledgerType={typeof type === "string" && uuid.safeParse(type).success ? type : null}
    />
  );
}
