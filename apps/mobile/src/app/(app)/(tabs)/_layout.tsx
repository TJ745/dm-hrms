import { Tabs } from "expo-router";
import { useTranslation } from "react-i18next";
import { useApp } from "../../../lib/session";
import { colors, fonts } from "../../../lib/theme";

/**
 * The tab bar (D74: one app; tabs by permission). Approvals shows for team leads and anyone
 * with a task waiting; attendance and leave follow the member's self-service permissions.
 */
export default function TabsLayout() {
  const { t } = useTranslation();
  const { can, openTasks, modules } = useApp();
  const on = (m: string) => modules.includes(m);
  return (
    <Tabs
      screenOptions={{
        headerTitleStyle: { fontFamily: fonts.semibold, color: colors.slate900 },
        tabBarActiveTintColor: colors.teal700,
        tabBarInactiveTintColor: colors.slate600,
        tabBarLabelStyle: { fontFamily: fonts.medium, fontSize: 13 },
        tabBarIconStyle: { display: "none" },
        tabBarItemStyle: { minHeight: 48, justifyContent: "center" },
        sceneStyle: { backgroundColor: colors.slate50 },
      }}
    >
      <Tabs.Screen name="home" options={{ title: t("nav.home") }} />
      <Tabs.Screen
        name="attendance"
        options={{
          title: t("nav.attendance"),
          href: on("attendance") && (can.punch || can.attendance) ? undefined : null,
        }}
      />
      <Tabs.Screen
        name="leave"
        options={{ title: t("nav.leave"), href: on("leave") && can.leave ? undefined : null }}
      />
      <Tabs.Screen
        name="approvals"
        options={{
          title: t("nav.approvals"),
          href: can.approvals ? undefined : null,
          tabBarBadge: openTasks > 0 ? openTasks : undefined,
        }}
      />
      <Tabs.Screen name="more" options={{ title: t("mobile.more.title") }} />
    </Tabs>
  );
}
