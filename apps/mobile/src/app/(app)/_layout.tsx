import { Redirect, Stack } from "expo-router";
import { useTranslation } from "react-i18next";
import { useSession } from "../../lib/session";
import { colors, fonts } from "../../lib/theme";

/** Everything after sign-in. Leaving the "ready" state (sign-out, lock) goes back to the start. */
export default function AppLayout() {
  const { t } = useTranslation();
  const { status } = useSession();
  if (status !== "ready") return <Redirect href="/" />;
  const title = (key: string) => ({ title: t(key), headerShown: true });
  return (
    <Stack
      screenOptions={{
        headerTintColor: colors.teal800,
        headerTitleStyle: { fontFamily: fonts.semibold, color: colors.slate900 },
        headerStyle: { backgroundColor: colors.white },
        contentStyle: { backgroundColor: colors.slate50 },
        headerBackButtonDisplayMode: "minimal",
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="scan" options={title("mobile.scan.title")} />
      <Stack.Screen name="correction" options={title("mobile.correction.title")} />
      <Stack.Screen name="leave-request" options={title("mobile.leaveRequest.title")} />
      <Stack.Screen name="team-leave" options={title("mobile.teamLeave.title")} />
      <Stack.Screen name="approval/[instanceId]" options={title("approvals.detailTitle")} />
      <Stack.Screen name="payslips" options={title("me.tabs.payslips")} />
      <Stack.Screen name="documents" options={title("me.documentsTitle")} />
      <Stack.Screen name="hr-requests" options={title("nav.hrRequests")} />
      <Stack.Screen name="hr-request-new" options={title("mobile.hrRequest.title")} />
      <Stack.Screen name="loans" options={title("me.tabs.loans")} />
      <Stack.Screen name="loan-request" options={title("mobile.loanRequest.title")} />
      <Stack.Screen name="team" options={title("nav.team")} />
      <Stack.Screen name="announcements" options={title("nav.announcements")} />
      <Stack.Screen name="notifications" options={title("nav.notifications")} />
      <Stack.Screen name="settings" options={title("mobile.settings.title")} />
    </Stack>
  );
}
