import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmployeeLeave } from "../../../leave/employee-leave";
import { leaveTabs } from "../../../leave/tabs";
import { loadEmployee } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("employees.tabs"))("leave") };
}

/** One employee's leave (MODULES I): balances and their ledger, requests, adjustments. */
export default async function EmployeeLeavePage({
  params,
  searchParams,
}: PageProps<"/[tenantSlug]/employees/[employeeId]/leave">) {
  const { tenantSlug, employeeId } = await params;
  const { ctx, employee } = await loadEmployee(tenantSlug, employeeId);
  if (!employee.can.leave) notFound();
  const type = (await searchParams).type;
  const slug = ctx.tenantSlug;
  // The member's own record: their requests open in self-service; others in the leave section.
  const own = employee.id === ctx.employeeId;
  const hr = leaveTabs(ctx).requests;
  return (
    <EmployeeLeave
      ctx={ctx}
      employeeId={employee.id}
      base={`/${slug}/employees/${employee.id}/leave`}
      requestHref={(id) => (own || !hr ? `/${slug}/me/leave/${id}` : `/${slug}/leave/requests/${id}`)}
      canRequest={employee.can.leaveRequest}
      canAdjust={employee.can.leaveAdjust}
      ledgerType={typeof type === "string" && uuid.safeParse(type).success ? type : null}
    />
  );
}
