import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getSession } from "@/server/session";
import { AuthCard } from "../auth-card";
import { InvitedSignupForm, SignupForm } from "./signup-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("auth.signup"))("title") };
}

/** D33: account, verification and workspace in one flow. From an invitation: the account only. */
export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  const sp = await searchParams;
  const invite = typeof sp.invite === "string" ? sp.invite : null;
  if (await getSession()) redirect(invite ? `/invite/${invite}` : "/select-tenant");
  const t = await getTranslations("auth.signup");
  return (
    <AuthCard
      title={invite ? t("invitedTitle") : t("title")}
      description={invite ? t("invitedDescription") : t("description")}
      footer={
        <p>
          {t("haveAccount")}{" "}
          <Link
            className="font-medium text-primary underline-offset-4 hover:underline"
            href={invite ? `/login?next=${encodeURIComponent(`/invite/${invite}`)}` : "/login"}
          >
            {t("signIn")}
          </Link>
        </p>
      }
    >
      {invite ? <InvitedSignupForm invite={invite} /> : <SignupForm />}
    </AuthCard>
  );
}
