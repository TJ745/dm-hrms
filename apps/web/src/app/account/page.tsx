import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Badge } from "@dmhr/ui/components/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { ShieldAlertIcon } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { PageHeader } from "@/components/page-header";
import { getPreferences, listMyLoginEvents, listMySessions } from "@/server/dal/account";
import { appDb } from "@/server/db";
import { requireSession } from "@/server/session";
import { revokeOtherSessionsAction, revokeSessionAction } from "./actions";
import { PasswordForm, PreferencesForm, RevokeOthers, RevokeSession, TwoFactorSection } from "./account-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("account"))("title") };
}

/** Preferences, password, two-factor, sessions and login history (API_AND_SERVER_ACTIONS §4 "Account"). */
export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const s = await requireSession("/account");
  // Sent here by the platform console, which needs two-factor sign-in (MODULES A).
  const needs2fa = (await searchParams).require === "2fa" && !s.user.twoFactorEnabled;
  const t = await getTranslations("account");
  const [prefs, sessions, events] = await Promise.all([
    getPreferences(appDb(), s.user.id),
    listMySessions(appDb(), s.user.id, s.session.id),
    listMyLoginEvents(appDb(), s.user.id),
  ]);
  return (
    <>
      <PageHeader title={t("title")} description={<bdi>{s.user.email}</bdi>} />
      {needs2fa ? (
        <Alert variant="warning" role="alert">
          <ShieldAlertIcon aria-hidden />
          <AlertDescription>{t("twoFactor.requiredForPlatform")}</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("preferences.title")}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <PreferencesForm
            value={{ locale: prefs.locale ?? "ar", digitPreference: prefs.digitPreference, showHijri: prefs.showHijri }}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("password.title")}</h2>
          </CardTitle>
          <CardDescription>{t("password.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <PasswordForm />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="flex items-center gap-2">
              {t("twoFactor.title")}
              <Badge variant={s.user.twoFactorEnabled ? "success" : "neutral"}>
                {s.user.twoFactorEnabled ? t("twoFactor.on") : t("twoFactor.off")}
              </Badge>
            </h2>
          </CardTitle>
          <CardDescription>{t("twoFactor.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <TwoFactorSection enabled={s.user.twoFactorEnabled} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("sessions.title")}</h2>
          </CardTitle>
          <CardDescription>{t("sessions.description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ul className="flex flex-col divide-y rounded-lg border">
            {sessions.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="flex min-w-0 flex-col">
                  <bdi className="truncate">{x.userAgent ?? t("sessions.unknownDevice")}</bdi>
                  <span className="text-caption text-muted-foreground">
                    <bdi className="font-mono">{x.ip ?? "—"}</bdi> · {t("sessions.lastActive")}{" "}
                    <DateTime value={x.updatedAt} />
                  </span>
                </span>
                {x.current ? (
                  <Badge variant="info">{t("sessions.current")}</Badge>
                ) : (
                  <RevokeSession action={revokeSessionAction.bind(null, x.id)} />
                )}
              </li>
            ))}
          </ul>
          {sessions.length > 1 ? <RevokeOthers action={revokeOtherSessionsAction} /> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t("history.title")}</h2>
          </CardTitle>
          <CardDescription>{t("history.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col divide-y rounded-lg border">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <span className="flex flex-col">
                  <span>
                    {t(`history.methods.${e.method.replace("+", "_")}`)} ·{" "}
                    <span className={e.outcome === "success" ? "text-success" : "text-danger"}>
                      {t(`history.outcomes.${e.outcome}`)}
                    </span>
                  </span>
                  <span className="text-caption text-muted-foreground">
                    <bdi className="font-mono">{e.ip ?? "—"}</bdi> · <bdi>{e.userAgent ?? "—"}</bdi>
                  </span>
                </span>
                <span className="text-caption text-muted-foreground">
                  <DateTime value={e.at} />
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
