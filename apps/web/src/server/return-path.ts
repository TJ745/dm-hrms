import "server-only";
import { serverEnv } from "@/env";

/** Only back into this app: a return address from a query string or a provider's redirect. */
export function sameOriginPath(url: string): string {
  try {
    const app = new URL(serverEnv().APP_URL);
    const target = new URL(url, app);
    return target.origin === app.origin ? `${target.pathname}${target.search}` : "/select-tenant";
  } catch {
    return "/select-tenant";
  }
}
