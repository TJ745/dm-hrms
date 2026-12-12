import "server-only";
import type { AnnouncementRow } from "@/server/dal/engagement/announcements";
import type { AnnouncementDefaults } from "./announcement-forms";

/** A time as a datetime-local value in Riyadh (UTC+3, no daylight saving). */
export const riyadhLocal = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 16);

export function defaultsOf(a: AnnouncementRow): AnnouncementDefaults {
  return {
    id: a.id,
    titleAr: a.titleAr,
    titleEn: a.titleEn,
    bodyAr: a.bodyAr,
    bodyEn: a.bodyEn,
    audienceKind: a.audience.kind,
    audienceIds: a.audience.kind === "tenant" ? [] : a.audience.ids,
    publishAt: riyadhLocal(a.publishAt),
    expiresAt: a.expiresAt ? riyadhLocal(a.expiresAt) : null,
    requiresAck: a.requiresAck,
    version: a.version,
  };
}
