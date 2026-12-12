import { Redirect } from "expo-router";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Txt } from "../components/ui";
import { useSession } from "../lib/session";
import { colors, space } from "../lib/theme";

/** D75: Face ID or fingerprint (or the phone's passcode) before the app opens. */
export default function Unlock() {
  const { t } = useTranslation();
  const { status, unlock, signOut } = useSession();

  // Ask once on arrival; the button asks again.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || status !== "locked") return;
    asked.current = true;
    void unlock();
  }, [status, unlock]);

  if (status !== "locked") return <Redirect href="/" />;

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.box}>
        <Txt variant="title" style={{ color: colors.teal800, textAlign: "center" }}>
          Dm HR
        </Txt>
        <Txt style={{ textAlign: "center" }}>{t("mobile.unlock.body")}</Txt>
        <Button label={t("mobile.unlock.action")} onPress={() => void unlock()} />
        <Button label={t("account.signOut")} variant="secondary" onPress={() => void signOut()} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.slate50 },
  box: { flex: 1, justifyContent: "center", padding: space.page, gap: space.gap },
});
