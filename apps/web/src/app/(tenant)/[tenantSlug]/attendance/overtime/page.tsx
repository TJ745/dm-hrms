import { cn } from "@dmhr/ui/lib/utils";
import { overtimeQuery } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { usable } from "@/server/context";
import { listOvertime } from "@/server/dal/attendance/overtime";
import { todayOf } from "@/server/dal/employees/access";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { MonthNav, monthRange } from "../parts";
import { attendanceTabs } from "../tabs";
import { OvertimeTable } from "./table";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("attendance"))("overtime.title") };
}

const STATUSES = ["pending", "approved", "rejected"] as const;

/** Overtime in the member's reach for a month (D50, D52: paid, or taken as time off). */
export default async function OvertimePage({ params, searchParams }: PageProps<"/[tenantSlug]/attendance/overtime">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!attendanceTabs(ctx).overtime) notFound();
  const query = overtimeQuery.parse(await searchParams);
  const range = monthRange(query.month, todayOf(ctx));
  const items = await pageRead(
    listOvertime(appDb(), ctx, { from: range.from, to: range.to, status: query.status ?? undefined }),
  );
  const t = await getTranslations("attendance");
  const base = `/${ctx.tenantSlug}/attendance/overtime`;
  const href = (over: { month?: string; status?: string | null }) => {
    const p = new URLSearchParams({ month: over.month ?? range.month });
    const status = over.status === undefined ? query.status : over.status;
    if (status) p.set("status", status);
    return `${base}?${p}`;
  };
  return (
    <div className="flex flex-col gap-4">
      <MonthNav range={range} href={(month) => href({ month })} />
      <nav aria-label={t("overtime.statusFilter")} className="overflow-x-auto border-b">
        <ul className="flex gap-1">
          {[null, ...STATUSES].map((s) => {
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
                  {s === null ? t("overtime.all") : t(`overtime.statuses.${s}`)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {items.length === 0 ? (
        <EmptyState title={t("overtime.empty")} />
      ) : (
        <OvertimeTable
          slug={ctx.tenantSlug}
          items={items}
          showEmployee
          canSubmit={usable(ctx, "overtime.manage")}
          timeOff={ctx.access.enabledModules.has("leave")}
        />
      )}
    </div>
  );
}
