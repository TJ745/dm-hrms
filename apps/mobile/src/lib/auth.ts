import { expoClient } from "@better-auth/expo/client";
import { emailOTPClient, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import * as SecureStore from "expo-secure-store";
import { API_URL, SCHEME } from "./config";

/**
 * BetterAuth's Expo client (ARCHITECTURE §7): the session cookie is kept in the phone's secure
 * storage and sent with every request. Sessions from the app last 30 days (D75).
 */
export const authClient = createAuthClient({
  baseURL: API_URL,
  plugins: [
    expoClient({ scheme: SCHEME, storagePrefix: "dmhr", cookiePrefix: "dmhr", storage: SecureStore }),
    twoFactorClient(),
    emailOTPClient(),
  ],
});

/** The cookie header the mobile API needs (the same session). */
export function sessionCookie(): Promise<string> {
  return authClient.getCookie();
}
