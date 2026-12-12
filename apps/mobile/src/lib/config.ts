import Constants from "expo-constants";
import { env } from "./env";

/** Where the app talks to: the web app's origin (API_AND_SERVER_ACTIONS §5.2). */
export const API_URL = env.apiUrl.replace(/\/$/, "");

/** The app's URL scheme (app.json `scheme`); the server trusts `dmhr://` (D74). */
export const SCHEME = "dmhr";

export const APP_VERSION = Constants.expoConfig?.version ?? "0.0.0";

/** The EAS project, needed for Expo push tokens (D72). */
export const EAS_PROJECT_ID =
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ??
  Constants.easConfig?.projectId ??
  null;
