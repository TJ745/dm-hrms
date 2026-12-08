import "server-only";
import { type DbClient, withUser } from "@dmhr/database";
import type { PreferencesInput } from "@dmhr/validation";
import { enqueue } from "../outbox";
import { DomainError } from "../result";

/** The signed-in user's own account (API_AND_SERVER_ACTIONS §4 "Account"). No tenant involved. */

export type Preferences = { locale: "ar" | "en" | null; digitPreference: "latn" | "arab"; showHijri: boolean };

export async function getPreferences(db: DbClient, userId: string): Promise<Preferences> {
  const u = await db.user.findUnique({
    where: { id: userId },
    select: { locale: true, digitPreference: true, showHijri: true },
  });
  if (!u) throw new DomainError("UNAUTHENTICATED");
  return {
    locale: u.locale === "ar" || u.locale === "en" ? u.locale : null,
    digitPreference: u.digitPreference,
    showHijri: u.showHijri,
  };
}

export async function updatePreferences(db: DbClient, userId: string, input: PreferencesInput): Promise<void> {
  await db.user.update({
    where: { id: userId },
    data: { locale: input.locale, digitPreference: input.digitPreference, showHijri: input.showHijri },
  });
}

/** The language toggle, when signed in: the saved preference wins over the cookie (ARCHITECTURE §5.1). */
export async function setMyLocale(db: DbClient, userId: string, locale: "ar" | "en"): Promise<void> {
  await db.user.update({ where: { id: userId }, data: { locale } });
}

export type SessionView = {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  ip: string | null;
  userAgent: string | null;
  current: boolean;
};

export async function listMySessions(db: DbClient, userId: string, currentSessionId: string): Promise<SessionView[]> {
  const rows = await db.session.findMany({
    where: { userId, expiresAt: { gt: new Date() } },
    orderBy: { updatedAt: "desc" },
    select: { id: true, createdAt: true, updatedAt: true, ipAddress: true, userAgent: true },
  });
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    ip: r.ipAddress,
    userAgent: r.userAgent,
    current: r.id === currentSessionId,
  }));
}

/** Ends one of the user's own sessions (never someone else's: the user ID is part of the match). */
export async function revokeMySession(db: DbClient, userId: string, sessionId: string): Promise<void> {
  const deleted = await db.session.deleteMany({ where: { id: sessionId, userId } });
  if (deleted.count === 0) throw new DomainError("NOT_FOUND");
  await enqueue(db, null, { type: "session.revoked", payload: { userId, tenantId: null } });
}

export async function revokeMyOtherSessions(db: DbClient, userId: string, currentSessionId: string): Promise<number> {
  const deleted = await db.session.deleteMany({ where: { userId, id: { not: currentSessionId } } });
  if (deleted.count > 0) await enqueue(db, null, { type: "session.revoked", payload: { userId, tenantId: null } });
  return deleted.count;
}

export type LoginEventView = {
  id: string;
  at: Date;
  ip: string | null;
  userAgent: string | null;
  method: string;
  outcome: string;
};

/** The user's own login history (class U: RLS shows only their rows). */
export async function listMyLoginEvents(db: DbClient, userId: string): Promise<LoginEventView[]> {
  return withUser(db, userId, (tx) =>
    tx.loginEvent.findMany({
      where: { userId },
      orderBy: { at: "desc" },
      take: 50,
      select: { id: true, at: true, ip: true, userAgent: true, method: true, outcome: true },
    }),
  );
}
