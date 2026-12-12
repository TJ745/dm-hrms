import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { api } from "./api";
import { APP_VERSION, EAS_PROJECT_ID } from "./config";

/**
 * Push notifications (D72): the app asks permission, gets its Expo push token and registers it
 * for the signed-in user; the worker sends through Expo. Signing out removes the token.
 */
const TOKEN_KEY = "dmhr.pushToken";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  }),
});

export async function registerForPush(): Promise<string | null> {
  // Simulators can't receive push; builds without an EAS project have no token.
  if (!Device.isDevice || !EAS_PROJECT_ID) return null;
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "Dm HR",
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== "granted") return null;
    const token = (await Notifications.getExpoPushTokenAsync({ projectId: EAS_PROJECT_ID })).data;
    await api("/push-devices", {
      method: "POST",
      body: { token, platform: Platform.OS === "ios" ? "ios" : "android", appVersion: APP_VERSION },
    });
    await SecureStore.setItemAsync(TOKEN_KEY, token);
    return token;
  } catch {
    // Push is optional: the in-app inbox still has everything.
    return null;
  }
}

export async function unregisterPush(): Promise<void> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!token) return;
  await api(`/push-devices/${encodeURIComponent(token)}`, { method: "DELETE" }).catch(() => undefined);
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

/**
 * Where a tapped notification leads. The worker sends the web link
 * (`https://…/{tenantSlug}/approvals/{instanceId}`); the app opens the matching screen.
 */
export function routeForLink(url: unknown): { slug: string | null; path: string } {
  if (typeof url !== "string") return { slug: null, path: "/notifications" };
  let parts: string[];
  try {
    parts = new URL(url).pathname.split("/").filter(Boolean);
  } catch {
    return { slug: null, path: "/notifications" };
  }
  const [slug = null, area, id] = parts;
  const uuid = /^[0-9a-f-]{36}$/i;
  if (area === "approvals" && id && uuid.test(id)) return { slug, path: `/approval/${id}` };
  if (area === "approvals") return { slug, path: "/approvals" };
  if (area === "requests") return { slug, path: "/hr-requests" };
  if (area === "announcements") return { slug, path: "/announcements" };
  if (area === "me" && id === "documents") return { slug, path: "/documents" };
  if (area === "me" && id === "payslips") return { slug, path: "/payslips" };
  return { slug, path: "/notifications" };
}
