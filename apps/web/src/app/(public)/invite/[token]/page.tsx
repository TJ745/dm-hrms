import { Button } from "@dmhr/ui/components/button";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { previewInvitation } from "@/server/dal/members";
import { appDb } from "@/server/db";
import { DomainError } from "@/server/result";
import { getSession, requestMeta } from "@/server/session";
import { AuthCard } from "../../auth-card";
import { AcceptInviteForm } from "./accept-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("invite"))("title") };
}

/**
 * An invitation link (MODULES D). The workspace is only named to a signed-in user, and every
 * unusable link looks the same, so links can't be probed.
 */
export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const t = await getTranslations("invite");
  const session = await getSession();
  const here = `/invite/${token}`;

  if (!session) {
    return (
      <AuthCard title={t("title")} description={t("signInFirst")}>
        <div className="flex flex-col gap-3">
          <Button asChild>
            <Link href={`/login?next=${encodeURIComponent(here)}`}>{t("signIn")}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/signup?invite=${encodeURIComponent(token)}`}>{t("createAccount")}</Link>
          </Button>
        </div>
      </AuthCard>
    );
  }

  let preview: Awaited<ReturnType<typeof previewInvitation>>;
  try {
    preview = await previewInvitation(appDb(), { token, userId: session.user.id, ip: (await requestMeta()).ip });
  } catch (error) {
    if (error instanceof DomainError && error.code === "RATE_LIMITED") {
      return (
        <AuthCard title={t("title")} description={t("rateLimited")}>
          {null}
        </AuthCard>
      );
    }
    throw error;
  }

  if (!preview || preview.status !== "open") {
    return (
      <AuthCard title={t("invalidTitle")} description={t("invalid")}>
        <Link className="font-medium text-primary underline-offset-4 hover:underline" href="/select-tenant">
          {t("goToWorkspaces")}
        </Link>
      </AuthCard>
    );
  }

  const sameAccount = preview.email.toLowerCase() === session.user.email.toLowerCase();
  return (
    <AuthCard
      title={t("joinTitle", { workspace: preview.tenantName })}
      description={t("joinDescription", { inviter: preview.inviterName })}
    >
      {sameAccount ? (
        <AcceptInviteForm token={token} />
      ) : (
        <p role="alert" className="text-danger">
          {t.rich("wrongAccount", {
            invited: () => <bdi className="font-medium">{preview.email}</bdi>,
            current: () => <bdi className="font-medium">{session.user.email}</bdi>,
          })}
        </p>
      )}
    </AuthCard>
  );
}
