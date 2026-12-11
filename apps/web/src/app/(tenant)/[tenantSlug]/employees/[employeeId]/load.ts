import "server-only";
import { uuid } from "@dmhr/validation";
import { notFound } from "next/navigation";
import { cache } from "react";
import { getEmployee } from "@/server/dal/employees/employees";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";

/**
 * One employee for the record's layout and tabs. Cached per request, so the field-level read
 * (and its audit entry for sensitive fields) happens once however many parts render it.
 */
export const loadEmployee = cache(async (tenantSlug: string, employeeId: string) => {
  if (!uuid.safeParse(employeeId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const employee = await pageRead(getEmployee(appDb(), ctx, employeeId));
  return { ctx, employee };
});

/** The record's tabs: the limited profile (a manager's report) has the summary only, plus attendance for their team. */
export function employeeTabs(employee: {
  level: string;
  can: { documents: boolean; attendance: boolean; schedule: boolean; leave: boolean; pay: boolean; loans: boolean };
}) {
  type Key = "profile" | "employment" | "family" | "documents" | "attendance" | "schedule" | "leave" | "pay" | "loans";
  const tabs: { key: Key; path: string }[] = [{ key: "profile", path: "" }];
  if (employee.level === "full") tabs.push({ key: "employment", path: "/employment" });
  if (employee.level !== "limited") tabs.push({ key: "family", path: "/family" });
  if (employee.can.documents) tabs.push({ key: "documents", path: "/documents" });
  if (employee.can.attendance) tabs.push({ key: "attendance", path: "/attendance" });
  if (employee.can.schedule) tabs.push({ key: "schedule", path: "/schedule" });
  if (employee.can.leave) tabs.push({ key: "leave", path: "/leave" });
  if (employee.can.pay) tabs.push({ key: "pay", path: "/pay" });
  if (employee.can.loans) tabs.push({ key: "loans", path: "/loans" });
  return tabs;
}
