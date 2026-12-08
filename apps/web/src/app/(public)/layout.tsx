import { getTranslations } from "next-intl/server";
import { LocaleSwitch } from "@/components/locale-switch";

/** Sign-in, signup and workspace selection: one centred column (PRD §3.1). */
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations("app");
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between px-6 py-4">
        <span className="text-h3 font-semibold text-primary">{t("name")}</span>
        <LocaleSwitch />
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-4 pt-6 pb-16 sm:pt-12">
        <div className="w-full max-w-md">{children}</div>
      </main>
    </div>
  );
}
