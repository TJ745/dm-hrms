import { defaultLocale, directions } from "@dmhr/i18n";
import ar from "@dmhr/i18n/messages/ar.json";
import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View } from "react-native";

// Phase 4 skeleton: proves Metro resolves shared workspace packages in the pnpm monorepo.
// The employee and manager apps are built in Phase 15 (D14).
export default function App() {
  const rtl = directions[defaultLocale] === "rtl";
  return (
    <View style={styles.container}>
      <Text style={[styles.title, rtl && styles.rtl]}>{ar.app.name}</Text>
      <Text style={[styles.body, rtl && styles.rtl]}>{ar.app.tagline}</Text>
      <StatusBar style="light" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#134E4A",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 8,
  },
  title: { color: "#FFFFFF", fontSize: 24, fontWeight: "600" },
  body: { color: "#CCFBF1", fontSize: 15, textAlign: "center" },
  rtl: { writingDirection: "rtl" },
});
