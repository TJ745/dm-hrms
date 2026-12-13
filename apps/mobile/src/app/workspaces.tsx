import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SafeAreaView } from "react-native-safe-area-context";
import { Badge, Button, Empty, ErrorText, Row, Screen, Txt } from "../components/ui";
import { useSession } from "../lib/session";
import { colors } from "../lib/theme";

/** Pick a workspace when the account belongs to more than one (switchable from Settings). */
export default function Workspaces() {
  const { t } = useTranslation();
  const router = useRouter();
  const { status, me, chooseTenant, signOut } = useSession();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);

  if (status === "signedOut") return <Redirect href="/sign-in" />;
  if (status === "locked") return <Redirect href="/unlock" />;

  const pick = async (slug: string) => {
    setBusy(slug);
    setError(null);
    try {
      await chooseTenant(slug);
      router.replace("/");
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.slate50 }}>
      <Screen>
        <Txt variant="title">{t("workspaces.selectTitle")}</Txt>
        {me && me.tenants.length === 0 ? (
          <Empty title={t("mobile.workspaces.none")} body={t("mobile.workspaces.noneBody")} />
        ) : null}
        {me?.tenants.map((w) => (
          <Row
            key={w.slug}
            title={w.name}
            subtitle={busy === w.slug ? t("mobile.loading") : null}
            onPress={() => void pick(w.slug)}
            end={
              w.status === "trialing" || w.status === "suspended" ? (
                <Badge
                  status={w.status === "suspended" ? "rejected" : "requested"}
                  label={t(`workspaces.status.${w.status}`)}
                />
              ) : null
            }
          />
        ))}
        <ErrorText error={error} />
        <Button label={t("workspaces.signOut")} variant="secondary" onPress={() => void signOut()} />
      </Screen>
    </SafeAreaView>
  );
}
