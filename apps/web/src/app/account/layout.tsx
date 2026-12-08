import { Button } from "@dmhr/ui/components/button";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LocaleSwitch } from "@/components/locale-switch";
import { requireSession } from "@/server/session";
import { signOut } from "../(public)/actions";

/** The user's own account: no tenant, so no tenant shell. */
export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  await requireSession("/account");
  const t = await getTranslations("account");
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-14 items-center gap-2 border-b bg-card px-4 lg:px-7">
        <Link href="/select-tenant" className="font-semibold text-primary">
          {t("backToWorkspaces")}
        </Link>
        <div className="ms-auto flex items-center gap-1">
          <LocaleSwitch />
          <form action={signOut}>
            <Button type="submit" variant="ghost" size="sm">
              {t("signOut")}
            </Button>
          </form>
        </div>
      </header>
      <main id="main" className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6">
        {children}
      </main>
    </div>
  );
}
