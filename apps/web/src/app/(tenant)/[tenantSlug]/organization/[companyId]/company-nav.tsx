"use client";

import { cn } from "@dmhr/ui/lib/utils";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Tabs between a company's pages, as links (each tab is its own page). */
export function CompanyNav({
  items,
  label,
}: {
  items: { href: string; label: string; exact: boolean }[];
  label: string;
}) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="overflow-x-auto border-b">
      <ul className="flex gap-1">
        {items.map((item) => {
          const current = item.exact ? pathname === item.href : pathname.startsWith(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "inline-flex h-10 items-center border-b-2 px-3 whitespace-nowrap text-muted-foreground hover:text-foreground",
                  current ? "border-primary font-medium text-foreground" : "border-transparent",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
