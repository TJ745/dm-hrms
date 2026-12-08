import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getPendingEmail } from "@/server/pending-email";
import { AuthCard } from "../auth-card";
import { ResendCode, VerifyEmailForm } from "./verify-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("auth.verify"))("title") };
}

/** Step 2 of signup (D32): the 6-digit code sent by email. */
export default async function VerifyEmailPage() {
  const t = await getTranslations("auth.verify");
  const email = await getPendingEmail("verify");
  if (!email) {
    return (
      <AuthCard title={t("title")} description={t("expired")}>
        <Link className="font-medium text-primary underline-offset-4 hover:underline" href="/login">
          {t("backToSignIn")}
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title={t("title")}
      description={t.rich("description", { email: () => <bdi className="font-medium text-foreground">{email}</bdi> })}
      footer={<ResendCode />}
    >
      <VerifyEmailForm />
    </AuthCard>
  );
}
