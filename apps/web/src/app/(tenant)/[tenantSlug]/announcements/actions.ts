"use server";

import "server-only";
import { announcementCreateInput, announcementIdInput, announcementUpdateInput } from "@dmhr/validation";
import {
  acknowledgeAnnouncement,
  createAnnouncement,
  deleteAnnouncement,
  updateAnnouncement,
} from "@/server/dal/engagement/announcements";
import { appDb } from "@/server/db";
import { formObject } from "@/server/form-data";
import { tenantAction } from "@/server/tenant-action";

// Announcements (Phase 13, MODULES M). HR manages them (`announcement.manage`, within its
// scope); every member acknowledges the ones meant for them that ask for it.

const PAGES = "/announcements";

export async function createAnnouncementAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    announcementCreateInput,
    formObject(fd, ["audienceIds"]),
    (ctx, d) => createAnnouncement(appDb(), ctx, d),
    PAGES,
  );
}

export async function updateAnnouncementAction(slug: string, _prev: unknown, fd: FormData) {
  return tenantAction(
    slug,
    announcementUpdateInput,
    formObject(fd, ["audienceIds"]),
    (ctx, d) => updateAnnouncement(appDb(), ctx, d),
    PAGES,
  );
}

export async function deleteAnnouncementAction(slug: string, announcementId: string) {
  return tenantAction(
    slug,
    announcementIdInput,
    { announcementId },
    (ctx, d) => deleteAnnouncement(appDb(), ctx, d.announcementId),
    PAGES,
  );
}

export async function acknowledgeAnnouncementAction(slug: string, announcementId: string) {
  return tenantAction(
    slug,
    announcementIdInput,
    { announcementId },
    (ctx, d) => acknowledgeAnnouncement(appDb(), ctx, d.announcementId),
    "",
  );
}
