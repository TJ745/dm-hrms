import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  type TextInputProps,
  TextInput,
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native";
import { ApiError, OfflineError, errorKey, isOnline, onConnectivity } from "../lib/api";
import { colors, fonts, space, type Tone, text, toneOf, tones } from "../lib/theme";

/**
 * The app's building blocks (DESIGN_SYSTEM §6, mobile): 44 px touch targets, 48 px primary
 * buttons, 12 px card radius, 16 px page padding, the web's colours and IBM Plex.
 */

export function Txt({
  children,
  variant = "body",
  style,
  numberOfLines,
}: {
  children: ReactNode;
  variant?: keyof typeof text;
  style?: TextStyle;
  numberOfLines?: number;
}) {
  return (
    <Text style={[text[variant], styles.auto, style]} numberOfLines={numberOfLines}>
      {children}
    </Text>
  );
}

/** A scrolling page with pull-to-refresh and the offline banner. */
export function Screen({
  children,
  refreshing,
  onRefresh,
  footer,
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** A sticky bar under the content (the form's submit button). */
  footer?: ReactNode;
}) {
  return (
    <View style={styles.page}>
      <OfflineBanner />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.teal700} />
          ) : undefined
        }
      >
        {children}
      </ScrollView>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );
}

export function Card({ children, onPress, style }: { children: ReactNode; onPress?: () => void; style?: ViewStyle }) {
  if (!onPress) return <View style={[styles.card, style]}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, pressed && styles.pressed, style]}
    >
      {children}
    </Pressable>
  );
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Txt variant="heading" style={styles.flex}>
          {title}
        </Txt>
        {action}
      </View>
      {children}
    </View>
  );
}

export function Button({
  label,
  onPress,
  variant = "primary",
  disabled,
  busy,
}: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  busy?: boolean;
}) {
  const online = useOnline();
  const off = disabled || busy || !online;
  const look = variant === "primary" ? styles.primary : variant === "danger" ? styles.dangerButton : styles.secondary;
  const labelColor = variant === "secondary" ? colors.teal800 : colors.white;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: !!busy }}
      style={({ pressed }) => [styles.button, look, pressed && styles.pressed, off && styles.disabled]}
    >
      {busy ? (
        <ActivityIndicator color={labelColor} />
      ) : (
        <Text style={[styles.buttonLabel, { color: labelColor }]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function Field({
  label,
  error,
  hint,
  ...input
}: TextInputProps & { label: string; error?: string | null; hint?: string }) {
  return (
    <View style={styles.field}>
      <Txt variant="label">{label}</Txt>
      <TextInput
        placeholderTextColor={colors.slate500}
        accessibilityLabel={label}
        {...input}
        style={[styles.input, input.multiline && styles.multiline, error ? styles.inputError : null]}
      />
      {hint && !error ? <Txt variant="muted">{hint}</Txt> : null}
      {error ? <Txt style={{ color: tones.danger.text }}>{error}</Txt> : null}
    </View>
  );
}

/** A short list of choices (leave type, request type…): large rows, one selected. */
export function Choice<V extends string>({
  label,
  options,
  value,
  onChange,
  error,
}: {
  label: string;
  options: { value: V; label: string; hint?: string }[];
  value: V | null;
  onChange: (v: V) => void;
  error?: string | null;
}) {
  return (
    <View style={styles.field}>
      <Txt variant="label">{label}</Txt>
      <View accessibilityRole="radiogroup" style={styles.choices}>
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={[styles.choice, selected && styles.choiceOn]}
            >
              <Txt style={selected ? { color: colors.teal800, fontFamily: fonts.medium } : undefined}>{o.label}</Txt>
              {o.hint ? <Txt variant="muted">{o.hint}</Txt> : null}
            </Pressable>
          );
        })}
      </View>
      {error ? <Txt style={{ color: tones.danger.text }}>{error}</Txt> : null}
    </View>
  );
}

export function Toggle({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
}) {
  return (
    <View style={styles.toggle}>
      <View style={styles.flex}>
        <Txt variant="label">{label}</Txt>
        {hint ? <Txt variant="muted">{hint}</Txt> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={label}
        trackColor={{ true: colors.teal700, false: colors.slate300 }}
        thumbColor={colors.white}
      />
    </View>
  );
}

export function Badge({ status, label }: { status?: string | null; label: string }) {
  const tone: Tone = toneOf(status);
  const c = tones[tone];
  return (
    <View style={[styles.badge, { backgroundColor: c.bg, borderColor: c.border }]}>
      <Text style={[styles.badgeText, { color: c.text }]}>{label}</Text>
    </View>
  );
}

/** A tappable list row: title, a line under it, and something at the end. */
export function Row({
  title,
  subtitle,
  end,
  onPress,
}: {
  title: string;
  subtitle?: string | null;
  end?: ReactNode;
  onPress?: () => void;
}) {
  return (
    <Card onPress={onPress} style={styles.row}>
      <View style={styles.flex}>
        <Txt variant="label" numberOfLines={2}>
          {title}
        </Txt>
        {subtitle ? <Txt variant="muted">{subtitle}</Txt> : null}
      </View>
      {end}
    </Card>
  );
}

export function Empty({ title, body }: { title: string; body?: string }) {
  return (
    <View style={styles.empty}>
      <Txt variant="heading" style={styles.center}>
        {title}
      </Txt>
      {body ? (
        <Txt variant="muted" style={styles.center}>
          {body}
        </Txt>
      ) : null}
    </View>
  );
}

export function Loading() {
  return (
    <View style={styles.empty} accessibilityLabel="loading">
      <ActivityIndicator color={colors.teal700} />
    </View>
  );
}

/** An error from the server, in the user's language. Field errors show by their fields. */
export function ErrorText({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;
  const body = error instanceof ApiError ? error.body : null;
  if (body?.fieldErrors && Object.keys(body.fieldErrors).length > 0 && !body.fieldErrors._form) {
    return (
      <View style={[styles.notice, { backgroundColor: tones.danger.bg, borderColor: tones.danger.border }]}>
        <Txt style={{ color: tones.danger.text }}>{t("errors.validation.summary")}</Txt>
      </View>
    );
  }
  const key = body?.fieldErrors?._form?.[0] ?? errorKey(error);
  return (
    <View style={[styles.notice, { backgroundColor: tones.danger.bg, borderColor: tones.danger.border }]}>
      <Txt style={{ color: tones.danger.text }}>{t(key, body?.params ?? {})}</Txt>
      {error instanceof OfflineError ? <Txt variant="muted">{t("mobile.offline.body")}</Txt> : null}
    </View>
  );
}

/** The message for one field from a validation error. */
export function useFieldError(error: unknown) {
  const { t } = useTranslation();
  return (field: string): string | null => {
    if (!(error instanceof ApiError)) return null;
    const keys = error.body.fieldErrors?.[field];
    return keys?.[0] ? t(keys[0]) : null;
  };
}

export function Notice({ tone = "info", children }: { tone?: Tone; children: ReactNode }) {
  const c = tones[tone];
  return (
    <View style={[styles.notice, { backgroundColor: c.bg, borderColor: c.border }]}>
      <Txt style={{ color: c.text }}>{children}</Txt>
    </View>
  );
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(isOnline());
  useEffect(() => onConnectivity(setOnline), []);
  return online;
}

/** DESIGN_SYSTEM §7.6: no connection → a banner, and submit buttons are disabled. */
export function OfflineBanner() {
  const { t } = useTranslation();
  const online = useOnline();
  if (online) return null;
  return (
    <View style={styles.offline} accessibilityRole="alert">
      <Txt style={{ color: tones.warning.text }}>{t("mobile.offline.title")}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  auto: { textAlign: "auto" },
  flex: { flex: 1 },
  center: { textAlign: "center" },
  page: { flex: 1, backgroundColor: colors.slate50 },
  content: { padding: space.page, gap: space.gap, paddingBottom: 32 },
  footer: {
    padding: space.page,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.slate200,
    backgroundColor: colors.white,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: space.radius,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.slate200,
    padding: 16,
    gap: 6,
  },
  pressed: { opacity: 0.85 },
  section: { gap: 8 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: space.touch },
  button: {
    minHeight: space.control,
    borderRadius: 8,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  primary: { backgroundColor: colors.teal700 },
  secondary: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.slate300 },
  dangerButton: { backgroundColor: tones.danger.text },
  disabled: { opacity: 0.5 },
  buttonLabel: { fontFamily: fonts.semibold, fontSize: 16 },
  field: { gap: 6 },
  input: {
    minHeight: space.touch,
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: colors.white,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.slate900,
    textAlign: "auto",
  },
  multiline: { minHeight: 96, textAlignVertical: "top" },
  inputError: { borderColor: tones.danger.text },
  choices: { gap: 8 },
  choice: {
    minHeight: space.touch,
    borderWidth: 1,
    borderColor: colors.slate300,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: colors.white,
    justifyContent: "center",
  },
  choiceOn: { borderColor: colors.teal700, backgroundColor: colors.teal50, borderWidth: 2 },
  toggle: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: space.touch },
  badge: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2, alignSelf: "flex-start" },
  badgeText: { fontFamily: fonts.medium, fontSize: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64 },
  empty: { paddingVertical: 32, alignItems: "center", gap: 6 },
  notice: { borderWidth: 1, borderRadius: 8, padding: 12, gap: 4 },
  offline: {
    backgroundColor: tones.warning.bg,
    borderBottomWidth: 1,
    borderBottomColor: tones.warning.border,
    paddingHorizontal: space.page,
    paddingVertical: 10,
  },
});
