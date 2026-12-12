import { Pressable, Text } from "react-native";
import { currentLocale, setLocale } from "../lib/i18n";
import { colors, fonts } from "../lib/theme";

/** Switches between Arabic and English; the label is the other language's name. */
export function LanguageSwitch() {
  const other = currentLocale() === "ar" ? "en" : "ar";
  return (
    <Pressable
      onPress={() => void setLocale(other)}
      accessibilityRole="button"
      style={{ minHeight: 44, minWidth: 44, justifyContent: "center", paddingHorizontal: 8 }}
    >
      <Text style={{ color: colors.teal700, fontFamily: fonts.medium, fontSize: 16 }}>
        {other === "ar" ? "العربية" : "English"}
      </Text>
    </Pressable>
  );
}
