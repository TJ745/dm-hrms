import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { MegaphoneIcon } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { LocaleSwitch } from "@/components/locale-switch";
import { MobileNav } from "@/components/shell/mobile-nav";
import type { NavItem } from "@/components/shell/nav";
import { SidebarNav } from "@/components/shell/sidebar-nav";
import { UserMenu } from "@/components/shell/user-menu";
import { getMaintenanceBanner } from "@/server/dal/banners";
import { getPlatformContext, type PlatformContext, platformAllows } from "@/server/dal/platform/context";
import { getSession } from "@/server/session";

export const metadata = { robots: { index: false } };

function navFor(ctx: PlatformContext, t: (k: string) => string): NavItem[] {
  const items: NavItem[] = [{ href: "/platform", label: t("dashboard"), icon: "home", exact: true }];
  if (platformAllows(ctx, "platform.tenant.view"))
    items.push({ href: "/platform/tenants", label: t("tenants"), icon: "tenants" });
  if (platformAllows(ctx, "platform.plan.manage"))
    items.push({ href: "/platform/plans", label: t("plans"), icon: "plans" });
  if (platformAllows(ctx, "platform.billing.view"))
    items.push({ href: "/platform/invoices", label: t("invoices"), icon: "invoices" });
  if (platformAllows(ctx, "platform.settings.manage")) {
    items.push({ href: "/platform/settings", label: t("settings"), icon: "settings" });
    items.push({ href: "/platform/staff", label: t("staff"), icon: "staff" });
  }
  if (platformAllows(ctx, "platform.audit.view"))
    items.push({ href: "/platform/activity", label: t("activity"), icon: "activity" });
  return items;
}

/**
 * The platform console shell (MODULES A): Dm HR staff only, with two-factor sign-in. Anyone
 * else gets a 404. Each page and action checks its own permission as well.
 */
export default async function PlatformLayout({ children }: LayoutProps<"/platform">) {
  const ctx = await getPlatformContext();
  const session = (await getSession())!;
  const [t, tShell, maintenance, locale] = await Promise.all([
    getTranslations("platform.nav"),
    getTranslations("shell"),
    getMaintenanceBanner(),
    getLocale(),
  ]);
  const items = navFor(ctx, t);
  const title = t("title");
  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2"
      >
        {tShell("skipToContent")}
      </a>
      <aside className="hidden w-60 shrink-0 flex-col gap-6 bg-sidebar px-3 py-5 lg:flex">
        <div className="px-3">
          <p className="text-caption text-teal-300">{tShell("product")}</p>
          <p className="truncate font-semibold text-white">{title}</p>
        </div>
        <SidebarNav items={items} label={tShell("navLabel")} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center gap-2 border-b bg-card px-4 lg:px-7">
          <MobileNav
            items={items}
            title={title}
            labels={{ open: tShell("openNav"), close: tShell("closeNav"), nav: tShell("navLabel") }}
          />
          <p className="truncate font-semibold lg:hidden">{title}</p>
          <div className="ms-auto flex items-center gap-1">
            <span className="hidden text-caption text-muted-foreground sm:inline">{t(`roles.${ctx.role}`)}</span>
            <LocaleSwitch />
            <UserMenu
              name={session.user.name}
              email={session.user.email}
              labels={{
                menu: tShell("userMenu"),
                account: tShell("account"),
                switchWorkspace: tShell("switchWorkspace"),
                signOut: tShell("signOut"),
              }}
            />
          </div>
        </header>
        {maintenance ? (
          <Alert variant="info" className="rounded-none border-x-0 border-t-0">
            <MegaphoneIcon aria-hidden />
            <AlertDescription>{locale === "ar" ? maintenance.messageAr : maintenance.messageEn}</AlertDescription>
          </Alert>
        ) : null}
        <main id="main" className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 px-4 py-6 lg:px-7">
          {children}
        </main>
      </div>
    </div>
  );
}
