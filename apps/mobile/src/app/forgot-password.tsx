import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Field, Notice, Screen, Txt } from "../components/ui";
import { authClient } from "../lib/auth";
import { authErrorKey } from "../lib/auth-errors";
import { colors } from "../lib/theme";

/** A 6-digit code by email, then a new password (the web's reset flow; signs out everywhere). */
export default function ForgotPassword() {
  const { t } = useTranslation();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const send = async () => {
    setBusy(true);
    setError(null);
    const res = await authClient.emailOtp.requestPasswordReset({ email: email.trim() }).catch(() => null);
    setBusy(false);
    if (!res) return setError("mobile.offline.title");
    if (res.error && res.error.status === 429) return setError("errors.rateLimited");
    // The answer is the same whether or not the address has an account.
    setSent(true);
  };

  const save = async () => {
    if (password.length < 8) return setError("errors.validation.passwordShort");
    if (password !== confirm) return setError("errors.validation.passwordMismatch");
    setBusy(true);
    setError(null);
    const res = await authClient.emailOtp
      .resetPassword({ email: email.trim(), otp: code.trim(), password })
      .catch(() => null);
    setBusy(false);
    if (!res) return setError("mobile.offline.title");
    if (res.error) return setError(authErrorKey(res.error, "code"));
    setDone(true);
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.slate50 }}>
      <Screen>
        <Txt variant="title">{sent ? t("auth.reset.codeTitle") : t("auth.reset.title")}</Txt>
        {done ? (
          <>
            <Notice tone="success">{t("auth.login.passwordReset")}</Notice>
            <Button label={t("auth.reset.backToSignIn")} onPress={() => router.replace("/sign-in")} />
          </>
        ) : !sent ? (
          <>
            <Txt>{t("auth.reset.description")}</Txt>
            <Field
              label={t("auth.reset.email")}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
            />
            {error ? <Notice tone="danger">{t(error)}</Notice> : null}
            <Button
              label={busy ? t("auth.reset.sending") : t("auth.reset.send")}
              onPress={send}
              busy={busy}
              disabled={!email}
            />
          </>
        ) : (
          <>
            <Txt>{t("mobile.reset.codeSent", { email: email.trim() })}</Txt>
            <Field
              label={t("auth.reset.code")}
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
            />
            <Field
              label={t("auth.reset.newPassword")}
              hint={t("auth.reset.passwordHint")}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
            />
            <Field
              label={t("auth.reset.confirmPassword")}
              value={confirm}
              onChangeText={setConfirm}
              secureTextEntry
              autoComplete="new-password"
            />
            {error ? <Notice tone="danger">{t(error)}</Notice> : null}
            <Button
              label={busy ? t("auth.reset.saving") : t("auth.reset.save")}
              onPress={save}
              busy={busy}
              disabled={!code || !password || !confirm}
            />
          </>
        )}
        {!done ? (
          <Button label={t("auth.reset.backToSignIn")} variant="secondary" onPress={() => router.replace("/sign-in")} />
        ) : null}
      </Screen>
    </SafeAreaView>
  );
}
