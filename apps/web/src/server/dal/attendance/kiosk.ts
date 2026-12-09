import "server-only";
import { type KioskToken, kioskToken } from "../../platform/kiosk";

/** The kiosk display's token for a paired device's credential, or null (see platform/kiosk). */
export function kioskDisplayToken(credential: string): Promise<KioskToken | null> {
  return kioskToken(credential);
}

export type { KioskToken };
