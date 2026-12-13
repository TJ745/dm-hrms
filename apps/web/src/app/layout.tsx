import { directions, isLocale, defaultLocale } from "@dmhr/i18n";
import { DirectionProvider } from "@dmhr/ui/components/direction-provider";
import { Toaster } from "@dmhr/ui/components/sonner";
import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Sans_Arabic } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { serverEnv } from "@/env";
import "./globals.css";

// D23: IBM Plex, self-hosted by next/font (downloaded at build time, served from our domain).
const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex-sans",
  display: "swap",
});
const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex-arabic",
  display: "swap",
});
const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
  display: "swap",
});

// <html lang dir> comes from the user's locale (profile, then cookie), and the
// locale isn't in the URL (ARCHITECTURE §5.1), so every page is request-bound. This opts the
// app out of static-shell validation; pages still stream with <Suspense> (Phase 4 finding).
export const instant = false;

export const metadata: Metadata = {
  title: { default: "Dm HR", template: "%s · Dm HR" },
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const raw = await getLocale();
  const locale = isLocale(raw) ? raw : defaultLocale;
  const dir = directions[locale];
  const { SENTRY_DSN, SENTRY_ENVIRONMENT } = serverEnv();

  return (
    <html lang={locale} dir={dir} className={`${plexSans.variable} ${plexArabic.variable} ${plexMono.variable}`}>
      {SENTRY_DSN ? (
        <head>
          {/* Read by instrumentation-client.ts (D89); a DSN is public by design. */}
          <meta name="sentry-dsn" content={SENTRY_DSN} />
          <meta name="sentry-environment" content={SENTRY_ENVIRONMENT} />
        </head>
      ) : null}
      <body>
        <NextIntlClientProvider>
          <DirectionProvider dir={dir}>
            {children}
            <Toaster position={dir === "rtl" ? "bottom-left" : "bottom-right"} dir={dir} />
          </DirectionProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
