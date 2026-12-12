import { formatMessage, isLocale, type Locale } from "@dmhr/i18n";
import ar from "@dmhr/i18n/messages/ar.json";
import en from "@dmhr/i18n/messages/en.json";
import { getLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import i18next, { type PostProcessorModule } from "i18next";
import { initReactI18next } from "react-i18next";

/**
 * The shared catalogues (packages/i18n), as the web uses them (ARCHITECTURE §11: i18next on
 * mobile). Messages are ICU MessageFormat, formatted by the same code as email and push.
 */
const LOCALE_KEY = "dmhr.locale";

const icu: PostProcessorModule = {
  type: "postProcessor",
  name: "icu",
  process: (value, _key, options, translator) =>
    formatMessage(value, (options ?? {}) as Record<string, string | number>, translator.language ?? "ar"),
};

/** Arabic unless the phone's first language is English (PRD §3: Arabic is the default). */
function deviceLocale(): Locale {
  const code = getLocales()[0]?.languageCode;
  return code === "en" ? "en" : "ar";
}

export async function initI18n(): Promise<void> {
  const saved = await SecureStore.getItemAsync(LOCALE_KEY);
  await i18next
    .use(icu)
    .use(initReactI18next)
    .init({
      resources: { ar: { translation: ar }, en: { translation: en } },
      lng: isLocale(saved) ? saved : deviceLocale(),
      fallbackLng: "ar",
      // ICU placeholders are single braces; i18next's own double braces never occur.
      interpolation: { escapeValue: false },
      postProcess: ["icu"],
      returnNull: false,
    });
}

export async function setLocale(locale: Locale): Promise<void> {
  await SecureStore.setItemAsync(LOCALE_KEY, locale);
  await i18next.changeLanguage(locale);
}

export function currentLocale(): Locale {
  return i18next.language === "en" ? "en" : "ar";
}

export { i18next };
