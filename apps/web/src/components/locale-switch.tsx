import { Button } from "@dmhr/ui/components/button";
import { getLocale, getTranslations } from "next-intl/server";
import { setLocale } from "@/app/_actions/locale";

/** Language toggle (DESIGN_SYSTEM §8): labelled in the language it switches to. */
export async function LocaleSwitch({ className }: { className?: string }) {
  const t = await getTranslations("common");
  const other = (await getLocale()) === "ar" ? "en" : "ar";
  return (
    <form action={setLocale} className={className}>
      <input type="hidden" name="locale" value={other} />
      <Button type="submit" variant="ghost" size="sm" lang={other}>
        {t("switchLanguage")}
      </Button>
    </form>
  );
}
