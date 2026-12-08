import { Button } from "@dmhr/ui/components/button";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

/**
 * Not found, also for records and workspaces outside the user's reach, so nobody can learn
 * whether something exists (DESIGN_SYSTEM §7.4).
 */
export default async function NotFound() {
  const t = await getTranslations("states.notFound");
  return (
    <main
      id="main"
      className="mx-auto flex min-h-[60dvh] max-w-lg flex-col items-center justify-center gap-4 px-6 text-center"
    >
      <p className="text-caption font-semibold text-primary">404</p>
      <h1 className="text-h1 font-semibold">{t("title")}</h1>
      <p className="text-muted-foreground">{t("body")}</p>
      <Button asChild variant="outline">
        <Link href="/select-tenant">{t("action")}</Link>
      </Button>
    </main>
  );
}
