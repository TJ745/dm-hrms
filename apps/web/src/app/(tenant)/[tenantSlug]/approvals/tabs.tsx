import { cn } from "@dmhr/ui/lib/utils";
import type { Route } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

export type ApprovalTab = "inbox" | "requests" | "delegations";

/** The approvals section's tabs. Delegations show to members who may delegate (D69). */
export async function ApprovalTabs({
  slug,
  current,
  delegations,
}: {
  slug: string;
  current: ApprovalTab;
  delegations: boolean;
}) {
  const t = await getTranslations("approvals");
  const base = `/${slug}/approvals`;
  const tabs: { key: ApprovalTab; href: string }[] = [
    { key: "inbox", href: base },
    { key: "requests", href: `${base}?tab=requests` },
    ...(delegations ? [{ key: "delegations" as const, href: `${base}/delegations` }] : []),
  ];
  return (
    <nav aria-label={t("tabsLabel")} className="flex gap-1 border-b">
      {tabs.map(({ key, href }) => (
        <Link
          key={key}
          href={href as Route}
          aria-current={current === key ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 font-medium text-muted-foreground hover:text-foreground",
            current === key ? "border-primary text-foreground" : "border-transparent",
          )}
        >
          {t(`tabs.${key}`)}
        </Link>
      ))}
    </nav>
  );
}
