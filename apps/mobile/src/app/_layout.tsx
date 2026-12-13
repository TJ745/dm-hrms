import { useFonts } from "expo-font";
import * as Notifications from "expo-notifications";
import { Stack, useRouter } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { I18nManager, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { currentLocale, i18next, initI18n } from "../lib/i18n";
import { routeForLink } from "../lib/push";
import { startSentry, wrapRoot } from "../lib/sentry";
import { SessionProvider, useSession } from "../lib/session";
import { colors, fonts } from "../lib/theme";
import plexBold from "../../assets/fonts/IBMPlexSansArabic-Bold.ttf";
import plexMedium from "../../assets/fonts/IBMPlexSansArabic-Medium.ttf";
import plexRegular from "../../assets/fonts/IBMPlexSansArabic-Regular.ttf";
import plexSemiBold from "../../assets/fonts/IBMPlexSansArabic-SemiBold.ttf";

void SplashScreen.preventAutoHideAsync();
startSentry();

/**
 * The app's root: fonts, translations and the session. Arabic lays out right to left
 * (DESIGN_SYSTEM §5); the direction follows the chosen language without a restart.
 */
export default wrapRoot(RootLayout);

function RootLayout() {
  const [fontsLoaded] = useFonts({
    [fonts.regular]: plexRegular,
    [fonts.medium]: plexMedium,
    [fonts.semibold]: plexSemiBold,
    [fonts.bold]: plexBold,
  });
  const [i18nReady, setI18nReady] = useState(false);
  const [locale, setLocaleState] = useState<"ar" | "en">("ar");

  useEffect(() => {
    void initI18n().then(() => {
      setLocaleState(currentLocale());
      setI18nReady(true);
    });
    const onChange = () => setLocaleState(currentLocale());
    i18next.on("languageChanged", onChange);
    return () => i18next.off("languageChanged", onChange);
  }, []);

  // Native controls (the back arrow, swipe gestures) follow the direction from the next launch.
  useEffect(() => {
    if (!i18nReady) return;
    I18nManager.allowRTL(true);
    if (I18nManager.isRTL !== (locale === "ar")) I18nManager.forceRTL(locale === "ar");
  }, [i18nReady, locale]);

  const ready = fontsLoaded && i18nReady;
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);
  if (!ready) return null;

  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, direction: locale === "ar" ? "rtl" : "ltr" }}>
        <SessionProvider>
          <StatusBar style="dark" />
          <NotificationTaps />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.slate50 },
            }}
          />
        </SessionProvider>
      </View>
    </SafeAreaProvider>
  );
}

/** A tapped push notification opens its screen, in its workspace. */
function NotificationTaps() {
  const router = useRouter();
  const { status, slug, chooseTenant, me } = useSession();
  const last = Notifications.useLastNotificationResponse();
  const [handled, setHandled] = useState<string | null>(null);

  useEffect(() => {
    if (!last || status !== "ready" || handled === last.notification.request.identifier) return;
    setHandled(last.notification.request.identifier);
    const target = routeForLink(last.notification.request.content.data?.url);
    void (async () => {
      if (target.slug && target.slug !== slug && me?.tenants.some((t) => t.slug === target.slug)) {
        await chooseTenant(target.slug).catch(() => undefined);
      }
      router.push(target.path as never);
    })();
  }, [last, status, slug, handled, chooseTenant, me, router]);
  return null;
}
