"use client";

import { cn } from "@dmhr/ui/lib/utils";
import {
  ActivityIcon,
  BanknoteIcon,
  BellIcon,
  CalendarClockIcon,
  CalendarRangeIcon,
  Building2Icon,
  ClipboardCheckIcon,
  ClockIcon,
  ContactRoundIcon,
  CreditCardIcon,
  DownloadIcon,
  FileCheckIcon,
  ChartColumnIcon,
  FileTextIcon,
  HandCoinsIcon,
  HistoryIcon,
  HouseIcon,
  KeyRoundIcon,
  LandmarkIcon,
  NetworkIcon,
  LifeBuoyIcon,
  MegaphoneIcon,
  InboxIcon,
  WorkflowIcon,
  UsersRoundIcon,
  PackageIcon,
  ReceiptTextIcon,
  ScrollTextIcon,
  SettingsIcon,
  ShieldCheckIcon,
  UserRoundIcon,
  UsersIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavIcon, NavItem } from "./nav";

const ICONS: Record<NavIcon, typeof HouseIcon> = {
  home: HouseIcon,
  approvals: ClipboardCheckIcon,
  notifications: BellIcon,
  members: UsersIcon,
  roles: KeyRoundIcon,
  audit: ScrollTextIcon,
  access: HistoryIcon,
  billing: CreditCardIcon,
  export: DownloadIcon,
  support: LifeBuoyIcon,
  tenants: Building2Icon,
  plans: PackageIcon,
  invoices: ReceiptTextIcon,
  settings: SettingsIcon,
  staff: ShieldCheckIcon,
  activity: ActivityIcon,
  organization: LandmarkIcon,
  orgChart: NetworkIcon,
  employees: ContactRoundIcon,
  documents: FileTextIcon,
  attendance: ClockIcon,
  shifts: CalendarClockIcon,
  leave: CalendarRangeIcon,
  payroll: BanknoteIcon,
  loans: HandCoinsIcon,
  settlements: FileCheckIcon,
  reports: ChartColumnIcon,
  team: UsersRoundIcon,
  announcements: MegaphoneIcon,
  hrRequests: InboxIcon,
  workflows: WorkflowIcon,
  me: UserRoundIcon,
};

/** Sidebar links. Active item: white text on teal-900 with a teal-300 start bar (DESIGN_SYSTEM §6). */
export function SidebarNav({ items, label, onNavigate }: { items: NavItem[]; label: string; onNavigate?: () => void }) {
  const pathname = usePathname();
  const matches = (item: NavItem) =>
    item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
  // Nested entries (Organization and its chart): only the most specific match is current.
  const activeHref = items
    .filter(matches)
    .map((i) => i.href)
    .sort((a, b) => b.length - a.length)[0];
  return (
    <nav aria-label={label}>
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => {
          const active = item.href === activeHref;
          const Icon = ICONS[item.icon];
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-10 items-center gap-3 rounded-md border-s-2 border-transparent px-3 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                  active && "border-teal-300 bg-sidebar-accent font-medium text-white",
                )}
              >
                <Icon className="size-5 shrink-0" aria-hidden />
                <span className="flex-1 truncate">{item.label}</span>
                {item.count ? (
                  <span className="min-w-6 rounded-sm bg-teal-300 px-1.5 text-center text-caption font-semibold text-teal-900 tabular">
                    {item.count}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
