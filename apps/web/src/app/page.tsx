import { Button } from "@dmhr/ui/components/button";
import { getLocale, getTranslations } from "next-intl/server";
import { setLocale } from "./_actions/locale";

// Temporary landing page for Phase 4. Replaced by sign-in and tenant routing in Phase 5.
export default async function Home() {
  const t = await getTranslations();
  const other = (await getLocale()) === "ar" ? "en" : "ar";

  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-6 px-6 py-16">
      <div className="flex flex-col gap-2">
        <p className="text-caption font-semibold text-primary">{t("app.name")}</p>
        <h1 className="text-h1 font-semibold">{t("setup.title")}</h1>
        <p className="text-muted-foreground">{t("app.tagline")}</p>
      </div>
      <p className="rounded-lg border border-info-border bg-info-bg px-4 py-3 text-foreground">{t("setup.body")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <form action={setLocale}>
          <input type="hidden" name="locale" value={other} />
          <Button type="submit" variant="outline" lang={other}>
            {t("common.switchLanguage")}
          </Button>
        </form>
        <Button asChild variant="ghost">
          <a href="/api/health">{t("setup.status")}</a>
        </Button>
      </div>
    </main>
  );
}
