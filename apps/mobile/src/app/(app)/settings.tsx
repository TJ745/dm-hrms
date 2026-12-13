import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Card, Choice, ErrorText, Notice, Screen, Section, Toggle, Txt } from "../../components/ui";
import { APP_VERSION } from "../../lib/config";
import { currentLocale, setLocale } from "../../lib/i18n";
import { useApp, useSession } from "../../lib/session";
import type { Preference } from "../../lib/types";
import { useTenantAction, useTenantApi } from "../../lib/use-api";

/**
 * Language, Face ID or fingerprint (D75), notification channels for this workspace (D72),
 * switching workspace and signing out (which removes this phone's push registration).
 */
export default function Settings() {
  const { t } = useTranslation();
  const router = useRouter();
  const app = useApp();
  const { me, biometric, setBiometric, signOut } = useSession();
  const prefs = useTenantApi<Preference[]>("/notification-preferences");
  const action = useTenantAction();
  const [bioProblem, setBioProblem] = useState(false);
  const [locale, setLocaleState] = useState(currentLocale());

  const toggleBiometric = async (on: boolean) => {
    setBioProblem(false);
    if (!(await setBiometric(on))) setBioProblem(true);
  };

  const setChannel = async (category: string, channel: "email" | "push", enabled: boolean) => {
    if (await action.run("/notification-preferences", "PUT", { category, channel, enabled })) void prefs.reload();
  };

  return (
    <Screen>
      <Section title={t("account.preferences.language")}>
        <Choice
          label={t("account.preferences.language")}
          value={locale}
          onChange={(l) => {
            setLocaleState(l);
            void setLocale(l);
          }}
          options={[
            { value: "ar", label: "العربية" },
            { value: "en", label: "English" },
          ]}
        />
      </Section>
      <Section title={t("mobile.settings.security")}>
        <Toggle
          label={t("mobile.settings.biometric")}
          hint={t("mobile.settings.biometricHint")}
          value={biometric}
          onChange={(on) => void toggleBiometric(on)}
        />
        {bioProblem ? <Notice tone="warning">{t("mobile.settings.biometricUnavailable")}</Notice> : null}
      </Section>
      <Section title={t("notifications.preferences.title")}>
        <Txt variant="muted">{t("notifications.preferences.pushNote")}</Txt>
        <ErrorText error={prefs.error ?? action.error} />
        {(prefs.data ?? []).map((p) => (
          <Card key={p.category}>
            <Txt variant="label">{t(`notifications.preferences.categories.${p.category}.name`)}</Txt>
            <Txt variant="muted">{t(`notifications.preferences.categories.${p.category}.hint`)}</Txt>
            {(["push", "email"] as const).map((ch) => (
              <Toggle
                key={ch}
                label={t(`notifications.preferences.${ch}`)}
                hint={p.channels[ch].mandatory ? t("notifications.preferences.always") : undefined}
                value={p.channels[ch].enabled}
                onChange={(on) => (p.channels[ch].mandatory ? undefined : void setChannel(p.category, ch, on))}
              />
            ))}
          </Card>
        ))}
      </Section>
      <Section title={t("mobile.settings.account")}>
        <Txt>{me?.user.email}</Txt>
        <Txt variant="muted">{app.tenant.name}</Txt>
        {(me?.tenants.length ?? 0) > 1 ? (
          <Button
            variant="secondary"
            label={t("mobile.settings.switchWorkspace")}
            onPress={() => router.push("/workspaces")}
          />
        ) : null}
        <Button variant="danger" label={t("account.signOut")} onPress={() => void signOut()} />
        <Txt variant="muted">{t("mobile.settings.version", { version: APP_VERSION })}</Txt>
      </Section>
    </Screen>
  );
}
