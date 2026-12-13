import { Link, Redirect } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Field, Notice, Screen, Txt } from "../components/ui";
import { authClient } from "../lib/auth";
import { authErrorKey } from "../lib/auth-errors";
import { useSession } from "../lib/session";
import { colors } from "../lib/theme";
import { LanguageSwitch } from "../components/language-switch";

type Method = "totp" | "email" | "backup";

/**
 * Sign in with email and password, then the second step when two-step verification is on
 * (authenticator, emailed code or backup code), as on the web. Sessions last 30 days (D75).
 */
export default function SignIn() {
  const { t } = useTranslation();
  const { status, start } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"password" | "code">("password");
  const [method, setMethod] = useState<Method>("totp");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  if (status === "ready" || status === "chooseTenant") return <Redirect href="/" />;

  const finish = async () => {
    await start();
  };

  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await authClient.signIn.email({ email: email.trim(), password });
      if (res.error) return setError(authErrorKey(res.error, "password"));
      if (res.data && "twoFactorRedirect" in res.data && res.data.twoFactorRedirect) {
        setStep("code");
        return;
      }
      await finish();
    } catch {
      setError("mobile.offline.title");
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { code: code.trim() };
      const res =
        method === "totp"
          ? await authClient.twoFactor.verifyTotp(body)
          : method === "email"
            ? await authClient.twoFactor.verifyOtp(body)
            : await authClient.twoFactor.verifyBackupCode(body);
      if (res.error) return setError(authErrorKey(res.error, "code"));
      await finish();
    } catch {
      setError("mobile.offline.title");
    } finally {
      setBusy(false);
    }
  };

  const sendEmailCode = async () => {
    setError(null);
    const res = await authClient.twoFactor.sendOtp().catch(() => null);
    if (!res || res.error) return setError(authErrorKey(res?.error ?? null, "code"));
    setInfo(t("auth.twoFactor.email.sent"));
  };

  const switchTo = (m: Method) => {
    setMethod(m);
    setCode("");
    setError(null);
    setInfo(null);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <Screen>
        <View style={styles.brand}>
          <Txt variant="title" style={{ color: colors.teal800 }}>
            Dm HR
          </Txt>
          <LanguageSwitch />
        </View>
        {step === "password" ? (
          <>
            <Txt variant="title">{t("auth.login.title")}</Txt>
            <Field
              label={t("auth.login.email")}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              textContentType="username"
            />
            <Field
              label={t("auth.login.password")}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="current-password"
              textContentType="password"
            />
            {error ? <Notice tone="danger">{t(error)}</Notice> : null}
            <Button
              label={busy ? t("auth.login.submitting") : t("auth.login.submit")}
              onPress={signIn}
              busy={busy}
              disabled={!email || !password}
            />
            <Link href="/forgot-password" style={styles.link}>
              {t("auth.login.forgot")}
            </Link>
            <Txt variant="muted">{t("mobile.signIn.newAccount")}</Txt>
          </>
        ) : (
          <>
            <Txt variant="title">{t("auth.twoFactor.title")}</Txt>
            <Txt>{t(`auth.twoFactor.${method === "backup" ? "backup" : method}.description`)}</Txt>
            {method === "email" ? (
              <Button label={t("auth.twoFactor.email.send")} variant="secondary" onPress={sendEmailCode} />
            ) : null}
            <Field
              label={t(`auth.twoFactor.${method}.label`)}
              value={code}
              onChangeText={setCode}
              autoCapitalize="none"
              keyboardType={method === "backup" ? "default" : "number-pad"}
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
            />
            {info ? <Notice tone="info">{info}</Notice> : null}
            {error ? <Notice tone="danger">{t(error)}</Notice> : null}
            <Button
              label={busy ? t("auth.twoFactor.submitting") : t("auth.twoFactor.submit")}
              onPress={verify}
              busy={busy}
              disabled={!code}
            />
            {method !== "totp" ? (
              <Button label={t("auth.twoFactor.totp.switch")} variant="secondary" onPress={() => switchTo("totp")} />
            ) : null}
            {method !== "email" ? (
              <Button label={t("auth.twoFactor.email.switch")} variant="secondary" onPress={() => switchTo("email")} />
            ) : null}
            {method !== "backup" ? (
              <Button
                label={t("auth.twoFactor.backup.switch")}
                variant="secondary"
                onPress={() => switchTo("backup")}
              />
            ) : null}
          </>
        )}
      </Screen>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.slate50 },
  brand: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 56 },
  link: { color: colors.teal700, fontSize: 16, paddingVertical: 12, textAlign: "center" },
});
