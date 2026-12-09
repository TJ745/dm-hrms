import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { KioskDisplay } from "./kiosk-display";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("kiosk"))("title") };
}

/**
 * The kiosk display (D49): a paired tablet at a branch shows a QR code that changes every
 * rotation; employees scan it with the mobile app (Phase 15). Public: the device's credential,
 * not a session, authorizes it.
 */
export default function KioskPage() {
  return <KioskDisplay />;
}
